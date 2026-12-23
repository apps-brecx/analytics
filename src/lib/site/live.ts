// Everything the Live now page shows, in one snapshot the browser re-reads every few seconds.
// Kept light: every query is bounded by an indexed time column, and the "typical day" figures
// (which read weeks of history) are cached for 10 minutes.
import { searchShort } from "./search-match";
import { AD_NAME_COLS, AD_NAME_JOIN } from "./queries";
import { safeDecode } from "../clean";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { likelyName } from "../signal-match";
import { cached } from "../timed";
import { STORE_TZ, startOfDayUtc, todayKey } from "../tz";
import { addDayKey } from "../days";
import { HUMAN, visitorName } from "./common";

export type LiveStatus = "browsing" | "product" | "cart" | "checkout" | "bought";
export type LiveStep = { t: number; type: string; path: string | null; label: string };
export type LiveVisitor = {
  id: string; visitorId: string; name: string; known: boolean; customerId: string | null; orders: number;
  status: LiveStatus; page: string; pageTitle: string; landing: string;
  channel: string; campaign: string | null; source: string | null;
  /** What they searched on Google, when known ("searched “x”", "likely searched “x”", "ad keyword “x”"). */
  search: string | null;
  /** Paid visits: the campaign's page in the dashboard, when the campaign is known by name. */
  campaignHref: string | null;
  device: string; browser: string | null; country: string | null;
  startedAt: number; lastAt: number; pages: number; engagedMs: number;
  returning: boolean; recorded: boolean; cartValue: number | null; cartItems: number | null;
  orderId: string | null; revenue: number | null; rage: number; errors: number;
  /** Chance this visit is a bot (lib/bot-score.ts) and why; likely bots never show here. */
  botScore: number | null; botWhy: string[];
  steps: LiveStep[];
};
export type LiveOrder = {
  id: string; name: string; at: number; total: number; units: number; salesChannel: string; web: boolean;
  firstOrder: boolean; customer: string | null; sessionId: string | null; channel: string | null;
};
export type Pace = { today: number[]; typical: number[]; soFar: number; typicalSoFar: number; typicalDay: number; basis: string };
export type LiveData = {
  at: number; hour: number; minute: number; weekday: string; channelCount: number;
  visitors: LiveVisitor[];
  orders: LiveOrder[];
  pace: { orders: Pace; sales: Pace; visitors: Pace };
};

const STEP_LABEL: Record<string, string> = {
  session_start: "Arrived", page_view: "Opened", product_viewed: "Viewed a product", add_to_cart: "Added to cart", remove_from_cart: "Removed from cart",
  cart_viewed: "Opened the cart", checkout_started: "Started checkout", checkout_contact_info_submitted: "Entered contact details",
  checkout_address_info_submitted: "Entered address", checkout_shipping_info_submitted: "Chose shipping", payment_info_submitted: "Entered payment",
  checkout_completed: "Bought", search_submitted: "Searched", rage_click: "Rage clicked", discount_tried: "Tried a discount code",
};
const STEP_TYPES = Object.keys(STEP_LABEL);

export function statusOf(s: { maxStep: number; orderId: string | null }): LiveStatus {
  if (s.orderId || s.maxStep >= 10) return "bought";
  if (s.maxStep >= 6) return "checkout";
  if (s.maxStep >= 4) return "cart";
  if (s.maxStep >= 3) return "product";
  return "browsing";
}

/** A readable name for a store path, using the product's own title when we have it. */
export function pageName(path: string, titles: Map<string, string>): string {
  const p = path.split("?")[0];
  if (p === "/" || p === "") return "Home page";
  if (p === "/cart") return "Cart";
  if (p.startsWith("/checkouts") || p.startsWith("/checkout")) return "Checkout";
  if (p.startsWith("/account")) return "Account / sign in";
  if (p === "/search") return "Search results";
  const prod = /\/products\/([^/]+)/.exec(p);
  if (prod) return titles.get(prod[1]) ?? nice(prod[1]);
  const coll = /^\/collections\/([^/]+)/.exec(p);
  if (coll) return coll[1] === "all" ? "All products" : `${nice(coll[1])} (collection)`;
  const page = /^\/pages\/([^/]+)/.exec(p);
  if (page) return nice(page[1]);
  const blog = /^\/blogs\/[^/]+\/([^/]+)/.exec(p);
  if (blog) return `${nice(blog[1])} (blog)`;
  return p;
}
/** decodeURIComponent that never throws: a shopper's link with a stray "%" would otherwise break the whole page. */
const decode = safeDecode;
/** Map rows, leaving out (and logging) any row that fails, so one odd visit or order can't take the page down. */
function eachSafe<T, R>(rows: T[], what: string, f: (r: T) => R): R[] {
  const out: R[] = [];
  for (const r of rows) { try { out.push(f(r)); } catch (e) { console.error(`[live] skipped a ${what}:`, (e as Error).message); } }
  return out;
}
const nice = (h: string) => { const s = decode(h).replace(/[-_]+/g, " ").trim(); return s.charAt(0).toUpperCase() + s.slice(1); };

const shortName = (first: string | null, last: string | null) => {
  const f = (first ?? "").trim(), l = (last ?? "").trim();
  return f ? `${f}${l ? ` ${l[0].toUpperCase()}.` : ""}` : null;
};

/** Hour of day (0-23) in the store's time zone, plus the weekday name. */
function storeClock(d: Date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, hour: "numeric", minute: "numeric", hourCycle: "h23", weekday: "long" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return { hour: Number(get("hour")) % 24, minute: Number(get("minute")), weekday: get("weekday") };
}

type Hourly = { day: string; h: number; orders: number; sales: number; visitors: number };

/** Orders, sales and visitors per store-zone hour for the days from `fromDay` up to (not incl.) `toDay`. */
async function hourly(fromDay: string, toDay: string, channels: string[]): Promise<Hourly[]> {
  const gte = startOfDayUtc(fromDay), lt = startOfDayUtc(toDay);
  const local = (col: Prisma.Sql) => Prisma.sql`((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})`;
  const [o, v] = await Promise.all([
    // Orders and sales the way Home and Shopify's sales report count them (Shopify's sales ledger, by the time each
    // sale or refund happened), so "Orders today" here always equals Home's orders and total sales for today.
    prisma.$queryRaw<{ day: string; h: number; n: bigint; v: number }[]>`
      SELECT to_char(${local(Prisma.sql`e."happenedAt"`)}, 'YYYY-MM-DD') AS day, extract(hour from ${local(Prisma.sql`e."happenedAt"`)})::int AS h,
             count(*) FILTER (WHERE e.counted) AS n, coalesce(sum(e.gross - e.discounts - e.returns + e.shipping + e.taxes + e.other), 0)::float8 AS v
      FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
      WHERE e."happenedAt" >= ${gte} AND e."happenedAt" < ${lt} AND NOT o.test
        AND o."channelKey" IN (${channels.length ? Prisma.join(channels) : Prisma.sql`NULL`}) GROUP BY 1, 2`,
    prisma.$queryRaw<{ day: string; h: number; n: bigint }[]>`
      SELECT to_char(${local(Prisma.sql`s."startedAt"`)}, 'YYYY-MM-DD') AS day, extract(hour from ${local(Prisma.sql`s."startedAt"`)})::int AS h, count(*) AS n
      FROM "WebSession" s WHERE s."startedAt" >= ${gte} AND s."startedAt" < ${lt} AND ${HUMAN} GROUP BY 1, 2`,
  ]);
  const map = new Map<string, Hourly>();
  const at = (day: string, h: number) => { const k = `${day}|${h}`; let r = map.get(k); if (!r) map.set(k, (r = { day, h, orders: 0, sales: 0, visitors: 0 })); return r; };
  for (const r of o) { const x = at(r.day, r.h); x.orders = Number(r.n); x.sales = Number(r.v); }
  for (const r of v) at(r.day, r.h).visitors = Number(r.n);
  return [...map.values()];
}

/**
 * A typical day for this weekday: the average of the same weekday over the last 4 weeks. Where fewer than 2 such
 * days have data (visit tracking only started recently), the average of every day we have in the last 4 weeks.
 */
async function typicalDay(today: string, weekday: string, channels: string[]) {
  return cached(`live:typical:${today}:${channels.join(",")}`, 10 * 60_000, async () => {
    const rows = await hourly(addDayKey(today, -28), today, channels);
    const sameDay = (d: string) => (addDayKeyDiff(today, d) % 7 === 0);
    const pick = (metric: "orders" | "sales" | "visitors") => {
      const days = new Set(rows.filter((r) => r[metric] > 0).map((r) => r.day));
      const same = [...days].filter(sameDay);
      const use = same.length >= 2 ? new Set(same) : days;
      const out = Array<number>(24).fill(0);
      for (const r of rows) if (use.has(r.day)) out[r.h] += r[metric];
      const n = Math.max(use.size, 1);
      return { hours: out.map((x) => x / n), basis: same.length >= 2 ? `a usual ${weekday} (average of the last ${same.length})` : `a usual day (average of the last ${use.size} days)` };
    };
    return { orders: pick("orders"), sales: pick("sales"), visitors: pick("visitors") };
  });
}
const addDayKeyDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

function pace(todayHours: number[], typicalHours: number[], hour: number, minute: number, basis: string): Pace {
  const frac = minute / 60;
  const cum = (a: number[]) => a.reduce<number[]>((acc, x, i) => { acc.push((acc[i - 1] ?? 0) + x); return acc; }, []);
  const t = cum(todayHours), ty = cum(typicalHours);
  const typicalSoFar = (ty[hour - 1] ?? 0) + typicalHours[hour] * frac;
  return { today: t.slice(0, hour + 1), typical: ty, soFar: t[hour] ?? 0, typicalSoFar, typicalDay: ty[23] ?? 0, basis };
}

/** The sales channels picked in the header (one choice for the whole dashboard, saved for everyone). */
export async function includedChannels(): Promise<string[]> {
  return (await prisma.salesChannel.findMany({ where: { included: true }, select: { key: true } })).map((c) => c.key);
}

/** The snapshot. Orders, sales and the usual-day line count only `channels` (sales channel keys). */
export async function liveData(channels: string[], now = new Date()): Promise<LiveData> {
  const since = new Date(now.getTime() - 30 * 60_000);
  const startFloor = new Date(now.getTime() - 6 * 3600_000); // lets Postgres use the startedAt index; visits end after 30 idle minutes
  const today = todayKey(now);
  const { hour, minute, weekday } = storeClock(now);

  const sessions = await prisma.$queryRaw<{
    id: string; visitorId: string; startedAt: Date; endedAt: Date; landingPage: string | null; channel: string; source: string | null; campaign: string | null;
    device: string | null; browser: string | null; country: string | null; pageviews: number; engagedMs: number; maxStep: number; orderId: string | null;
    revenue: number | null; rageClicks: number; errors: number; exitPath: string | null; firstSeen: Date; customerId: string | null; firstName: string | null;
    lastName: string | null; likely: boolean; ordersCount: number | null; recorded: boolean; term: string | null;
    searchTerms: { q: string; clicks: number }[] | null; searchExact: boolean | null; searchKeyword: string | null;
    campaignKey: string | null; campaignName: string | null; botScore: number | null; botWhy: string[] | null;
  }[]>`
    SELECT s.id, s."visitorId", s."botScore", s."botWhy", s."startedAt", s."endedAt", s."landingPage", s.channel, s.source, s.campaign, s.device, s.browser, s.country,
           s.pageviews, s."engagedMs", s."maxStep", s."orderId", s.revenue::float8 AS revenue, s."rageClicks", s.errors, s."exitPath",
           v."firstSeen", (v."matchState" = 'likely') AS likely, c.id AS "customerId", c."firstName", c."lastName", c."ordersCount",
           EXISTS (SELECT 1 FROM "Replay" r WHERE r."sessionId" = s.id) AS recorded,
           s.term, vs.terms "searchTerms", vs.exact "searchExact", vs.keyword "searchKeyword", ${AD_NAME_COLS}
    FROM "WebSession" s
    JOIN "Visitor" v ON v.id = s."visitorId"
    LEFT JOIN "VisitSearch" vs ON vs."sessionId" = s.id
    ${AD_NAME_JOIN}
    LEFT JOIN "Person" p ON p.id = v."personId"
    LEFT JOIN "Customer" c ON c.id = p."customerId"
    WHERE s."startedAt" >= ${startFloor} AND s."endedAt" >= ${since} AND ${HUMAN}
    ORDER BY s."endedAt" DESC LIMIT 400`;

  const ids = sessions.map((s) => s.id);
  const dayStart = startOfDayUtc(today);
  const [events, checkouts, orders, todayRows, typical] = await Promise.all([
    ids.length ? prisma.$queryRaw<{ sessionId: string; ts: Date; type: string; path: string | null }[]>`
      SELECT "sessionId", ts, type, path FROM (
        SELECT e."sessionId", e.ts, e.type, e.path, row_number() OVER (PARTITION BY e."sessionId" ORDER BY e.ts DESC) AS rn
        FROM "Event" e WHERE e."sessionId" IN (${Prisma.join(ids)}) AND e.ts >= ${startFloor} AND e.type IN (${Prisma.join(STEP_TYPES)})
      ) x WHERE rn <= 12 ORDER BY ts DESC` : Promise.resolve([]),
    ids.length ? prisma.$queryRaw<{ sessionId: string; value: number | null; items: number | null }[]>`
      SELECT DISTINCT ON (e."sessionId") e."sessionId", (e.props->>'value')::float8 AS value, (e.props->>'items')::int AS items
      FROM "Event" e WHERE e.type = 'checkout_started' AND e.ts >= ${startFloor} AND e."sessionId" IN (${Prisma.join(ids)})
      ORDER BY e."sessionId", e.ts DESC` : Promise.resolve([]),
    prisma.order.findMany({
      where: { processedAt: { gte: dayStart }, test: false, cancelledAt: null, totalSales: { gt: 0 }, channelKey: { in: channels } }, orderBy: { processedAt: "desc" }, take: 40,
      select: { id: true, name: true, processedAt: true, totalSales: true, units: true, channelName: true, channelKey: true, isFirstOrder: true, visitorId: true, customer: { select: { firstName: true, lastName: true } } },
    }),
    hourly(today, addDayKey(today, 1), channels),
    typicalDay(today, weekday, channels),
  ]);

  // Product titles for the pages people are on.
  const handles = new Set<string>();
  for (const s of sessions) for (const p of [s.exitPath, s.landingPage]) { const m = p && /\/products\/([^/?]+)/.exec(p); if (m) handles.add(m[1]); }
  const prods = handles.size ? await prisma.product.findMany({ where: { handle: { in: [...handles] } }, select: { handle: true, title: true } }) : [];
  const titles = new Map(prods.map((p) => [p.handle ?? "", p.title]));

  const stepsOf = new Map<string, LiveStep[]>();
  eachSafe(events, "step", (e) => {
    const list = stepsOf.get(e.sessionId) ?? [];
    list.push({ t: e.ts.getTime(), type: e.type, path: e.path, label: e.type === "page_view" ? `Opened ${pageName(e.path ?? "/", titles)}` : STEP_LABEL[e.type] ?? e.type });
    stepsOf.set(e.sessionId, list);
  });
  const cartOf = new Map(checkouts.map((c) => [c.sessionId, c]));

  // Orders: link website orders back to the visit that placed them.
  const visitOf = new Map(sessions.filter((s) => s.orderId).map((s) => [s.orderId!, s]));
  const orderVisitors = orders.filter((o) => o.visitorId && !visitOf.has(o.id)).map((o) => o.visitorId!);
  const orderSessions = orderVisitors.length ? await prisma.webSession.findMany({
    where: { visitorId: { in: orderVisitors }, startedAt: { gte: new Date(dayStart.getTime() - 86_400_000) } }, orderBy: { startedAt: "desc" },
    select: { id: true, visitorId: true, channel: true, orderId: true },
  }) : [];
  const lastVisit = new Map<string, { id: string; channel: string; orderId: string | null }>();
  for (const s of orderSessions) { const have = lastVisit.get(s.visitorId); if (!have || (s.orderId && !have.orderId)) lastVisit.set(s.visitorId, s); }

  const visitors: LiveVisitor[] = eachSafe(sessions, "visit", (s) => {
    const page = s.exitPath ?? s.landingPage ?? "/";
    const cart = cartOf.get(s.id);
    const named = likelyName(shortName(s.firstName, s.lastName), s.likely);
    return {
      id: s.id, visitorId: s.visitorId, name: named ?? visitorName(s.visitorId), known: Boolean(s.customerId), customerId: s.customerId, orders: s.ordersCount ?? 0,
      status: statusOf(s), page, pageTitle: pageName(page, titles), landing: s.landingPage ?? "/",
      channel: s.channel, campaign: s.campaignName ?? (s.campaign ? decode(s.campaign.replace(/\+/g, " ")) : null), source: s.source,
      campaignHref: s.campaignKey ? `/ads/${encodeURIComponent(s.campaignKey)}` : null,
      // the worked-out search; until then a search ad's keyword from its link (Shopping links carry a product id instead)
      search: searchShort({ exact: s.searchExact, terms: s.searchTerms, keyword: s.searchKeyword }) ?? (s.channel === "google_paid" && s.term && !/^shopify_/i.test(s.term) ? `ad keyword “${decode(s.term.replace(/\+/g, " "))}”` : null),
      device: s.device === "tablet" ? "mobile" : s.device ?? "desktop", browser: s.browser, country: s.country,
      startedAt: s.startedAt.getTime(), lastAt: s.endedAt.getTime(), pages: s.pageviews, engagedMs: s.engagedMs,
      returning: s.firstSeen.getTime() < s.startedAt.getTime() - 30 * 60_000 || (s.ordersCount ?? 0) > 0, recorded: s.recorded,
      cartValue: cart?.value ?? null, cartItems: cart?.items ?? null, orderId: s.orderId, revenue: s.revenue, rage: s.rageClicks, errors: s.errors,
      botScore: s.botScore ?? null, botWhy: s.botWhy ?? [],
      steps: stepsOf.get(s.id) ?? [],
    };
  });

  const liveOrders: LiveOrder[] = eachSafe(orders, "order", (o) => {
    const v = visitOf.get(o.id) ?? (o.visitorId ? lastVisit.get(o.visitorId) : undefined);
    return {
      id: o.id, name: o.name, at: o.processedAt.getTime(), total: Number(o.totalSales), units: o.units, salesChannel: o.channelName,
      web: o.channelKey === "online_store" || Boolean(o.visitorId), firstOrder: o.isFirstOrder,
      customer: o.customer ? shortName(o.customer.firstName, o.customer.lastName) : null, sessionId: v?.id ?? null, channel: v?.channel ?? null,
    };
  });

  const byHour = (m: "orders" | "sales" | "visitors") => { const a = Array<number>(24).fill(0); for (const r of todayRows) a[r.h] += r[m]; return a; };
  return {
    at: now.getTime(), hour, minute, weekday, channelCount: channels.length,
    visitors, orders: liveOrders,
    pace: {
      orders: pace(byHour("orders"), typical.orders.hours, hour, minute, typical.orders.basis),
      sales: pace(byHour("sales"), typical.sales.hours, hour, minute, typical.sales.basis),
      visitors: pace(byHour("visitors"), typical.visitors.hours, hour, minute, typical.visitors.basis),
    },
  };
}
