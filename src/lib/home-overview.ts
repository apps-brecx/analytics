// The figures behind Home's overview sections. Each section reads its own, so one can stream in without the others, and
// uses the same functions and rules as the page it links to. Results are kept for two minutes. The wording and the
// arithmetic are in lib/overview.ts.
import { Prisma } from "@prisma/client";
import { attributionTable, type AttrRow } from "./attribution-report";
import { prisma } from "./db";
import type { DigestT } from "./ai";
import { dayCut } from "./day-cut";
import { funnel, landingPages } from "./funnel";
import { EMAIL_LIST, type EmailList } from "./integrations/shopify-email";
import { orderPaths } from "./journeys";
import { channelOverview, visitsByChannel } from "./marketing";
import { pageBySlug } from "./marketing-links";
import { attributedByChannel } from "./metrics";
import { pageName, pathCounts, searchGroup, tellApart, daysLeft, bestTimes, type HourRow, type PathCounts, type SearchGroup, type SearchRow, type Times, type Who } from "./overview";
import { productTable } from "./products";
import { dueToReorder } from "./reorder";
import { HUMAN } from "./site/common";
import { cached } from "./timed";
import { STORE_TZ, dayKey, eachDay, rangeKey, todayKey, utcBounds, type Range } from "./tz";

const n = (v: unknown) => (v == null ? 0 : Number(v));
export type OverviewOpts = { range: Range; compareRange: Range | null; channels: string[]; model: string; window: number };
type Row = Record<string, unknown>;
const TTL = 120_000;
const keep = <T,>(name: string, o: OverviewOpts, fn: () => Promise<T>) =>
  cached(`home:${name}:${rangeKey(o.range)}:${o.compareRange ? rangeKey(o.compareRange) : ""}:${o.model}:${o.window}:${o.channels.join(",")}`, TTL, fn);
const inChannels = (channels: string[]) => (channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`);
const NET = Prisma.sql`(e.gross - e.discounts - e.returns)`;

// ------------------------------------------------------------------ what to do next

export type Todo = { day: string; items: { title: string; sub: string; what: string; action: string; good: boolean; severity: "high" | "medium" | "low" }[] };
/** The findings of the last nightly check, most important first (the same ones as on the Alerts page). */
export async function todo(): Promise<Todo | null> {
  const row = await prisma.insight.findFirst({ where: { kind: "daily_digest" }, orderBy: { createdAt: "desc" } });
  const d = row?.data as (DigestT & { day: string }) | undefined;
  if (!d) return null;
  return {
    day: d.day,
    items: d.items.slice(0, 6).map((i) => ({
      title: i.title, what: i.what, action: i.action, good: i.good, severity: i.severity,
      sub: i.impactUsdPerWeek ? `About $${Math.round(Math.abs(i.impactUsdPerWeek)).toLocaleString("en-US")} a week in sales` : i.good ? "Good news" : i.severity === "high" ? "Needs a look soon" : "Worth a look",
    })),
  };
}

// ------------------------------------------------------------------ channels

export type ChannelRow = AttrRow & { visits: number };
/** `today` = each channel's sales so far today, left out when today is all that is picked. */
export type ChannelSales = { rows: ChannelRow[]; was: ChannelRow[] | null; today: Record<string, number> | null };
/** One row per marketing channel, the same figures as the Channels page. */
export const channelSales = (o: OverviewOpts) => keep("channels", o, async (): Promise<ChannelSales> => {
  const base = { channels: o.channels, model: o.model, window: o.window, level: "channel" as const }, day = todayKey();
  const read = async (range: Range) => {
    const [rows, visits] = await Promise.all([attributionTable({ ...base, range }), visitsByChannel(range)]);
    return rows.filter((r) => r.orders || r.spend || r.platValue).map((r) => ({ ...r, visits: visits.get(r.channel) ?? 0 }));
  };
  const onlyToday = o.range.from === day && o.range.to === day;
  const [rows, was, now] = await Promise.all([read(o.range), o.compareRange ? read(o.compareRange) : null, onlyToday ? null : attributedByChannel({ from: day, to: day }, o.channels, o.model, o.window)]);
  return { rows, was, today: now && Object.fromEntries(now.map((r) => [r.channel, n(r.revenue)])) };
});

export type AdOverview = { now: Awaited<ReturnType<typeof channelOverview>>; was: Awaited<ReturnType<typeof channelOverview>> | null };
export const adOverview = (slug: "meta" | "google", o: OverviewOpts) => keep(slug, o, async (): Promise<AdOverview> => {
  const page = pageBySlug(slug)!, base = { channels: o.channels, model: o.model, window: o.window };
  const [now, was] = await Promise.all([channelOverview(page, { ...base, range: o.range }), o.compareRange ? channelOverview(page, { ...base, range: o.compareRange }) : null]);
  return { now, was };
});

type EmailSide = { sales: number; spend: number; profit: number; orders: number; share: number; sent: number; opens: number; clicks: number; unsubs: number; texts: number; joined: number | null };
export type EmailOverview = { now: EmailSide; was: EmailSide | null; days: { day: string; sales: number }[]; opens: { sent: number; opens: number }[]; list: { email: number; sms: number } | null };
export const emailOverview = (o: OverviewOpts) => keep("email", o, async (): Promise<EmailOverview> => {
  const list = ((await prisma.setting.findUnique({ where: { key: EMAIL_LIST } }))?.value ?? null) as EmailList | null;
  const side = async (range: Range) => {
    const x = { range, channels: o.channels, model: o.model, window: o.window };
    const [email, sms, all, cut] = await Promise.all([channelOverview(pageBySlug("email")!, x), channelOverview(pageBySlug("sms")!, x), attributedByChannel(range, o.channels, o.model, o.window), dayCut(range)]);
    const e = email.totals, s = sms.totals, total = all.reduce((a, r) => a + n(r.revenue), 0), sales = e.revenue + s.revenue;
    // Joiners come by the day: the cut day of a comparison counts for the part of it that had gone by. Unknown days leave the figure out.
    const days = eachDay(range.from, range.to), known = list && days.every((d) => list.joined[d] != null);
    const joined = known ? days.reduce((a, d) => a + list.joined[d] * (cut?.day === d ? cut.share : 1), 0) : null;
    const f: EmailSide = { sales, spend: e.spend + s.spend, profit: e.profit + s.profit, orders: e.orders + s.orders, share: total ? sales / total : 0, sent: e.emailRecipients, opens: e.emailOpens, clicks: e.emailClicks, unsubs: e.emailUnsubs, texts: s.emailRecipients, joined };
    return { f, series: email.series.map((d, i) => ({ day: d.day, sales: d.revenue + (sms.series[i]?.revenue ?? 0) })) };
  };
  const [now, was, stats] = await Promise.all([side(o.range), o.compareRange ? side(o.compareRange) : null,
    prisma.emailStatDaily.groupBy({ by: ["date"], where: { channel: "email", date: { gte: new Date(o.range.from), lte: new Date(o.range.to) } }, _sum: { recipients: true, opens: true } })]);
  const by = new Map(stats.map((r) => [r.date.toISOString().slice(0, 10), r._sum]));
  return { now: now.f, was: was?.f ?? null, days: now.series, opens: now.series.map((d) => ({ sent: n(by.get(d.day)?.recipients), opens: n(by.get(d.day)?.opens) })), list: list ? { email: list.email, sms: list.sms } : null };
});

// ------------------------------------------------------------------ website

/** The first day our tracking counted visits. */
export const trackingStart = () => cached("home:tracking-start", 3_600_000, async () => {
  const r = await prisma.webSession.findFirst({ where: { isBot: false }, orderBy: { startedAt: "asc" }, select: { startedAt: true } });
  return r ? dayKey(r.startedAt) : null;
});

export const leaving = (o: OverviewOpts) => keep("leaving", o, async (): Promise<Record<Who, number[]>> => {
  const rows = await funnel(o.range, "device", 20), at = [0, 2, 3, 5, 9];
  const add = (match: (k: string) => boolean) => at.map((i) => rows.filter((r) => match(r.key)).reduce((a, r) => a + r.steps[i], 0));
  return { all: add(() => true), mobile: add((k) => k === "mobile" || k === "tablet"), desktop: add((k) => k === "desktop") };
});

export const paths = (o: OverviewOpts) => keep("paths", o, async (): Promise<{ all: PathCounts; new: PathCounts; returning: PathCounts }> => {
  const p = (await orderPaths(o.range, o.channels, o.window)).paths;
  return { all: pathCounts(p), new: pathCounts(p.filter((x) => x.isFirstOrder)), returning: pathCounts(p.filter((x) => !x.isFirstOrder)) };
});

/** Every visit from Google (ads and unpaid), grouped by what was searched. */
export const googleSearches = (o: OverviewOpts) => keep("searches", o, async (): Promise<SearchRow[]> => {
  const b = utcBounds(o.range);
  const rows = await prisma.$queryRaw<{ q: string | null; visits: number; orders: number; sales: number }[]>`
    SELECT lower(v.terms->0->>'q') q, COUNT(*)::int visits, COUNT(s."orderId")::int orders, COALESCE(SUM(COALESCE(s.revenue, o."netSales")) FILTER (WHERE s."orderId" IS NOT NULL), 0)::float8 sales
      FROM "WebSession" s LEFT JOIN "VisitSearch" v ON v."sessionId" = s.id LEFT JOIN "Order" o ON o.id = s."orderId"
     WHERE s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND ${HUMAN}
       AND (s.channel = 'google_paid' OR (s.channel = 'organic_search' AND s.source ILIKE '%google%'))
     GROUP BY 1`;
  const out = new Map<SearchGroup, SearchRow>((["ours", "flavor", "brand", "unknown"] as const).map((g) => [g, { group: g, visits: 0, orders: 0, sales: 0 }]));
  for (const r of rows) { const x = out.get(searchGroup(r.q))!; x.visits += r.visits; x.orders += r.orders; x.sales += r.sales; }
  return [...out.values()];
});

export type FirstPage = { path: string; name: string; visits: number; bought: number; sales: number };
export const firstPages = (o: OverviewOpts) => keep("landing", o, async (): Promise<{ rows: FirstPage[]; store: number | null }> => {
  const [land, { all }] = await Promise.all([landingPages(o.range), leaving(o)]);
  const top = land.filter((r) => !/^\/checkout/.test(r.page)).slice(0, 10);
  const handles = top.flatMap((r) => /^\/products\/([^/]+)/.exec(r.page)?.[1] ?? []);
  const names = new Map((handles.length ? await prisma.product.findMany({ where: { handle: { in: handles } }, select: { handle: true, title: true } }) : []).map((p) => [p.handle!, p.title]));
  return { rows: top.map((r) => ({ path: r.page, name: pageName(r.page, names), visits: r.sessions, bought: r.purchases, sales: r.revenue })), store: all[0] ? all[4] / all[0] : null };
});

// ------------------------------------------------------------------ products and customers

export type ProductLine = { id: string; title: string; image: string | null; sales: number; was: number | null; units: number; margin: number | null };
export type StockLine = { id: string; title: string; image: string | null; stock: number; days: number; sold: number };
export type ProductLists = { top: ProductLine[]; up: ProductLine[]; down: ProductLine[]; low: StockLine[]; out: number };
/** The card shows five and, when it has height to spare, more of these. */
const SHOWN = 10;

export const productLists = (o: OverviewOpts) => keep("products", o, async (): Promise<ProductLists> => {
  const [now, was, stock, all] = await Promise.all([
    productTable(o.range, o.channels),
    o.compareRange ? productTable(o.compareRange, o.channels) : null,
    // Stock against what sold in the last 30 days on every sales channel, for products on sale in the store.
    // Last month's sale lines are read first (MATERIALIZED): left to itself Postgres walks every order line of every product.
    prisma.$queryRaw<{ id: string; stock: number; sold: number }[]>`
      WITH recent AS MATERIALIZED (SELECT s."lineId", s."orderId", s.quantity FROM "SaleLine" s WHERE s."happenedAt" >= now() - interval '30 days'),
      sold AS MATERIALIZED (
        SELECT l."productId" id, SUM(r.quantity)::int sold FROM recent r JOIN "OrderLine" l ON l.id = r."lineId" JOIN "Order" o ON o.id = r."orderId"
         WHERE NOT o.test GROUP BY 1 HAVING SUM(r.quantity) >= 10),
      stock AS MATERIALIZED (SELECT v."productId" id, SUM(v.inventory)::int stock FROM "Variant" v GROUP BY 1 HAVING COUNT(v.inventory) > 0)
      SELECT p.id, stock.stock, sold.sold FROM sold JOIN stock ON stock.id = sold.id JOIN "Product" p ON p.id = sold.id WHERE upper(p.status) = 'ACTIVE'`,
    prisma.product.findMany({ select: { id: true, title: true, handle: true, imageUrl: true } }),
  ]);
  const named = new Map(tellApart(all).map((p) => [p.id, p]));
  const before = new Map((was ?? []).map((r) => [r.key, r]));
  const line = (r: (typeof now)[number]): ProductLine => ({
    id: r.key, title: named.get(r.key)?.title ?? r.title, image: named.get(r.key)?.imageUrl ?? null, sales: r.revenue, was: was ? before.get(r.key)?.revenue ?? 0 : null, units: r.units,
    margin: r.revenue > 0 && !r.uncosted ? (r.revenue - r.cogs) / r.revenue : null,
  });
  const cur = now.map(line), have = new Set(cur.map((r) => r.id));
  // A product that sold before and not at all now is a drop too.
  const gone = (was ?? []).filter((r) => !have.has(r.key)).map((r): ProductLine => ({ ...line(r), sales: 0, was: r.revenue, units: 0, margin: null }));
  const moved = was ? [...cur, ...gone].map((r) => ({ r, d: r.sales - (r.was ?? 0) })) : [];
  const low = stock.flatMap((s) => {
    const days = daysLeft({ stock: s.stock, sold30: s.sold }), p = named.get(s.id);
    return days == null || !p ? [] : [{ id: s.id, title: p.title, image: p.imageUrl, stock: Math.max(0, s.stock), days, sold: s.sold }];
  });
  const out = low.filter((x) => x.stock < 1).sort((a, b) => b.sold - a.sold), soon = low.filter((x) => x.stock > 0 && x.days < 60).sort((a, b) => a.days - b.days || b.sold - a.sold);
  return {
    top: cur.slice(0, SHOWN),
    up: moved.filter((x) => x.d > 0).sort((a, b) => b.d - a.d).slice(0, SHOWN).map((x) => x.r),
    down: moved.filter((x) => x.d < 0).sort((a, b) => a.d - b.d).slice(0, SHOWN).map((x) => x.r),
    // Products already out would fill the list by themselves: the two that sold most, then the ones there is still time for.
    low: [...out.slice(0, 2), ...soon].slice(0, SHOWN), out: out.length,
  };
});

/** Customers who ever came back, and those whose usual time to rebuy falls in the next 7 days (all time, these sales channels). */
export const repeatFacts = (channels: string[]) => cached(`home:repeat:${channels.join(",")}`, 15 * 60_000, async () => {
  const [[r], due] = await Promise.all([
    prisma.$queryRaw<{ customers: number; again: number }[]>`
      SELECT COUNT(*)::int customers, COUNT(*) FILTER (WHERE k > 1)::int again
        FROM (SELECT o."customerId", COUNT(*) k FROM "Order" o WHERE o."customerId" IS NOT NULL AND o."cancelledAt" IS NULL AND NOT o.test ${inChannels(channels)} GROUP BY 1) x`,
    channels.length ? dueToReorder(channels, { aheadDays: 7, overdueDays: 0, limit: 100_000 }) : [],
  ]);
  return { again: r.customers ? r.again / r.customers : null, due: due.length };
});

// ------------------------------------------------------------------ where and when

export type StateRow = { orders: number; sales: number; was: number | null; newCustomers: number };
export type States = { states: Record<string, StateRow>; other: number };
/** The 50 states and DC; everywhere else (Puerto Rico, military addresses, other countries, no address) is added up apart. */
export const STATE_CODES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");
export const salesByState = (o: OverviewOpts) => keep("states", o, async (): Promise<States> => {
  const read = (range: Range) => {
    const b = utcBounds(range);
    return prisma.$queryRaw<{ st: string | null; orders: number; sales: number; first: number }[]>`
      SELECT CASE WHEN o.country = 'US' THEN upper(o.province) END st, COUNT(*) FILTER (WHERE e.counted)::int orders, SUM(${NET})::float8 sales, COUNT(*) FILTER (WHERE e.counted AND o."isFirstOrder")::int first
        FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
       WHERE NOT o.test AND e."happenedAt" >= ${b.gte} AND e."happenedAt" < ${b.lt} ${inChannels(o.channels)} GROUP BY 1`;
  };
  const [now, was] = await Promise.all([read(o.range), o.compareRange ? read(o.compareRange) : null]);
  const known = new Set(STATE_CODES), states: Record<string, StateRow> = {};
  const row = (st: string) => (states[st] ??= { orders: 0, sales: 0, was: was ? 0 : null, newCustomers: 0 });
  let other = 0;
  for (const r of now) if (r.st && known.has(r.st)) Object.assign(row(r.st), { orders: r.orders, sales: r.sales, newCustomers: r.first }); else other += r.sales;
  for (const r of was ?? []) if (r.st && known.has(r.st)) row(r.st).was = r.sales;
  return { states, other };
});

export const buyingTimes = (o: OverviewOpts) => keep("times", o, async (): Promise<Times> => {
  const b = utcBounds(o.range), local = Prisma.sql`((e."happenedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})`;
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT to_char(t, 'YYYY-MM-DD') AS day, EXTRACT(HOUR FROM t)::int AS hour, SUM(c)::int orders, SUM(net)::float8 sales
      FROM (SELECT ${local} t, CASE WHEN e.counted THEN 1 ELSE 0 END c, ${NET} net FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
             WHERE NOT o.test AND e.kind = 'order' AND e."happenedAt" >= ${b.gte} AND e."happenedAt" < ${b.lt} ${inChannels(o.channels)}) x
     GROUP BY 1, 2`;
  // Today isn't over, so it would pull the averages down; it only counts when it is all there is.
  const days = eachDay(o.range.from, o.range.to), whole = days.filter((d) => d < todayKey());
  return bestTimes(rows as HourRow[], whole.length ? whole : days);
});
