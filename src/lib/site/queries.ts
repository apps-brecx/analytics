// Queries behind the website health pages. Everything is limited to real
// visitors (see HUMAN) inside the selected date range.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { hot, timedSql } from "../timed";
import { utcBounds, type Range } from "../tz";
import { HUMAN, PAGE_TYPE, dayOf, deviceSql, n, type Device } from "./common";
import { ANALYZED_SQL, FLAG_SCORE_SQL, SUGGESTED_SQL, sessionMarks } from "./flags";

type Row = Record<string, unknown>;
const inRange = (range: Range) => { const b = utcBounds(range); return Prisma.sql`s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt}`; };
const evRange = (range: Range) => { const b = utcBounds(range); return Prisma.sql`e.ts >= ${b.gte} AND e.ts < ${b.lt}`; };
// Sessions picked by start time, plus a matching (slightly padded) window on their events so the time index is used.
const sessEv = (range: Range) => { const b = utcBounds(range); return Prisma.sql`s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND e.ts >= ${b.gte} AND e.ts < ${new Date(b.lt.getTime() + 86_400_000)}`; };

// ---------------------------------------------------------------- overview
export type Daily = { day: string; sessions: number; bounces: number; rage: number; dead: number; err: number; purchases: number; recorded: number };

async function overviewNow(range: Range, device: Device) {
  const where = Prisma.sql`${inRange(range)} AND ${HUMAN} ${deviceSql(device)}`;
  const [daily, [tot], [bots], [vit]] = await Promise.all([
    timedSql<Row>`
      SELECT ${dayOf(Prisma.sql`s."startedAt"`)} AS day, COUNT(*)::int sessions,
             COUNT(*) FILTER (WHERE s.pageviews <= 1 AND s."engagedMs" < 10000)::int bounces,
             COUNT(*) FILTER (WHERE s."rageClicks" > 0)::int rage, COUNT(*) FILTER (WHERE s."deadClicks" > 0)::int dead,
             COUNT(*) FILTER (WHERE s.errors > 0)::int err, COUNT(*) FILTER (WHERE s."maxStep" >= 10)::int purchases, COUNT(r."sessionId")::int recorded
        FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id WHERE ${where} GROUP BY 1 ORDER BY 1`,
    timedSql<Row>`
      SELECT COUNT(*)::int sessions, COUNT(DISTINCT s."visitorId")::int visitors, COALESCE(SUM(s."engagedMs"), 0)::float engaged, COALESCE(SUM(s.pageviews), 0)::int pageviews,
             COUNT(*) FILTER (WHERE s."maxStep" >= 2)::int s2, COUNT(*) FILTER (WHERE s."maxStep" >= 3)::int s3, COUNT(*) FILTER (WHERE s."maxStep" >= 4)::int s4,
             COUNT(*) FILTER (WHERE s."maxStep" >= 6)::int s6, COUNT(*) FILTER (WHERE s."maxStep" >= 10)::int s10
        FROM "WebSession" s WHERE ${where}`,
    timedSql<Row>`SELECT COUNT(*)::int n FROM "WebSession" s WHERE ${inRange(range)} AND NOT (${HUMAN})`,
    timedSql<Row>`
      SELECT percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>'lcp')::float) lcp, COUNT(*)::int samples
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type = 'web_vitals' AND ${evRange(range)} AND ${HUMAN} ${deviceSql(device)} AND e.props->>'lcp' IS NOT NULL`,
  ]);
  const d: Daily[] = daily.map((r) => ({ day: String(r.day), sessions: n(r.sessions), bounces: n(r.bounces), rage: n(r.rage), dead: n(r.dead), err: n(r.err), purchases: n(r.purchases), recorded: n(r.recorded) }));
  const sum = (k: keyof Daily) => d.reduce((a, x) => a + (x[k] as number), 0);
  return {
    daily: d,
    sessions: n(tot.sessions), visitors: n(tot.visitors), engagedMs: n(tot.engaged), pageviews: n(tot.pageviews),
    bounces: sum("bounces"), rage: sum("rage"), dead: sum("dead"), err: sum("err"), purchases: sum("purchases"), recorded: sum("recorded"),
    funnel: [n(tot.sessions), n(tot.s2), n(tot.s3), n(tot.s4), n(tot.s6), n(tot.s10)],
    botsHidden: n(bots.n), lcp: vit.lcp == null ? null : n(vit.lcp), lcpSamples: n(vit.samples),
  };
}
export const FUNNEL_STAGES = ["Visited", "Engaged", "Viewed a product", "Added to cart", "Started checkout", "Purchased"];
export const STAGE_MIN_STEP = [1, 2, 3, 4, 6, 10];

/** Where the people who left at each stage were last seen. stage = index into FUNNEL_STAGES they reached but did not pass. */
async function lastPagesAtStageNow(range: Range, device: Device) {
  const rows = await timedSql<Row>`
    SELECT CASE WHEN s."maxStep" >= 6 THEN 4 WHEN s."maxStep" >= 4 THEN 3 WHEN s."maxStep" >= 3 THEN 2 WHEN s."maxStep" >= 2 THEN 1 ELSE 0 END stage,
           COALESCE(s."exitPath", s."landingPage", '/') path, COUNT(*)::int n
      FROM "WebSession" s WHERE ${inRange(range)} AND ${HUMAN} ${deviceSql(device)} AND s."maxStep" < 10
     GROUP BY 1, 2 ORDER BY 3 DESC`;
  const out: { path: string; n: number }[][] = [[], [], [], [], []];
  for (const r of rows) { const st = n(r.stage); if (out[st].length < 3) out[st].push({ path: String(r.path), n: n(r.n) }); }
  return out;
}

async function exitPagesNow(range: Range, device: Device) {
  const rows = await timedSql<Row>`
    WITH views AS (
      SELECT e.path, COUNT(DISTINCT e."sessionId")::int v FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type = 'page_view' AND e.path IS NOT NULL AND ${sessEv(range)} AND ${HUMAN} ${deviceSql(device)} GROUP BY 1),
    exits AS (
      SELECT s."exitPath" path, COUNT(*)::int x FROM "WebSession" s
       WHERE ${inRange(range)} AND ${HUMAN} ${deviceSql(device)} AND s."maxStep" < 6 AND s."exitPath" IS NOT NULL GROUP BY 1)
    SELECT v.path, v.v views, COALESCE(x.x, 0) exits FROM views v LEFT JOIN exits x ON x.path = v.path ORDER BY 3 DESC, 2 DESC LIMIT 10`;
  return rows.map((r) => ({ path: String(r.path), views: n(r.views), exits: n(r.exits) }));
}

export type FlowRow = { pages: string[]; out: "Purchased" | "Checkout" | "Left"; n: number };
async function pageFlowNow(range: Range, device: Device): Promise<FlowRow[]> {
  const rows = await timedSql<Row>`
    WITH pv AS (
      SELECT e."sessionId", ${PAGE_TYPE} t, ROW_NUMBER() OVER (PARTITION BY e."sessionId" ORDER BY e.ts, e.id) rn
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type = 'page_view' AND ${sessEv(range)} AND ${HUMAN} ${deviceSql(device)}),
    seq AS (
      SELECT "sessionId", MAX(t) FILTER (WHERE rn = 1) p1, MAX(t) FILTER (WHERE rn = 2) p2, MAX(t) FILTER (WHERE rn = 3) p3, MAX(t) FILTER (WHERE rn = 4) p4, MAX(rn) pages
        FROM pv WHERE rn <= 5 GROUP BY 1)
    SELECT p1, p2, p3, p4, (pages > 4) more, CASE WHEN s."maxStep" >= 10 THEN 'Purchased' WHEN s."maxStep" >= 6 THEN 'Checkout' ELSE 'Left' END out, COUNT(*)::int n
      FROM seq JOIN "WebSession" s ON s.id = seq."sessionId" GROUP BY 1, 2, 3, 4, 5, 6`;
  return rows.map((r) => ({
    pages: [r.p1, r.p2, r.p3, r.p4].filter(Boolean).map(String).concat(r.more ? ["…more"] : []),
    out: String(r.out) as FlowRow["out"], n: n(r.n),
  }));
}

async function pageHealthNow(range: Range, device: Device, limit = 25) {
  const rows = await timedSql<Row>`
    SELECT e.path, COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'page_view')::int views,
           COUNT(*) FILTER (WHERE e.type = 'click')::int clicks,
           COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'rage_click')::int rage,
           COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'dead_click')::int dead,
           AVG(LEAST(1, CASE WHEN e.props->>'dh' IS NOT NULL AND (e.props->>'dh')::float > 0 THEN (e.props->>'maxY')::float / (e.props->>'dh')::float ELSE (e.props->>'scroll')::float / 100 END)) FILTER (WHERE e.type = 'page_hidden') reach,
           AVG(LEAST(600000, (e.props->>'engagedMs')::float)) FILTER (WHERE e.type = 'page_hidden') engaged,
           percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>'lcp')::float) FILTER (WHERE e.type = 'web_vitals' AND e.props->>'lcp' IS NOT NULL) lcp
      FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
     WHERE e.type IN ('page_view','click','rage_click','dead_click','page_hidden','web_vitals') AND e.path IS NOT NULL AND ${sessEv(range)} AND ${HUMAN} ${deviceSql(device)}
     GROUP BY 1 HAVING COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'page_view') > 0 ORDER BY 2 DESC LIMIT ${limit}`;
  const exits = new Map((await timedSql<Row>`
    SELECT s."exitPath" path, COUNT(*)::int x FROM "WebSession" s WHERE ${inRange(range)} AND ${HUMAN} ${deviceSql(device)} AND s."maxStep" < 6 AND s."exitPath" IS NOT NULL GROUP BY 1`).map((r) => [String(r.path), n(r.x)]));
  return rows.map((r) => ({
    path: String(r.path), views: n(r.views), clicks: n(r.clicks), rage: n(r.rage), dead: n(r.dead), exits: exits.get(String(r.path)) ?? 0,
    reach: r.reach == null ? null : n(r.reach), engagedMs: r.engaged == null ? null : n(r.engaged), lcp: r.lcp == null ? null : n(r.lcp),
  }));
}

async function checkoutStepsNow(range: Range) {
  const [steps, alerts] = await Promise.all([
    timedSql<Row>`
      SELECT e.type, COUNT(DISTINCT e."sessionId")::int n FROM "Event" e
       WHERE e.type IN ('checkout_started','checkout_contact_info_submitted','checkout_address_info_submitted','checkout_shipping_info_submitted','payment_info_submitted','checkout_completed') AND ${evRange(range)} GROUP BY 1`,
    timedSql<Row>`
      SELECT e.props->>'msg' msg, COUNT(*)::int hits, COUNT(DISTINCT e."sessionId")::int sessions FROM "Event" e
       WHERE e.type = 'js_error' AND e.props->>'src' = 'checkout_alert' AND ${evRange(range)} GROUP BY 1 ORDER BY 3 DESC LIMIT 8`,
  ]);
  const by = new Map(steps.map((r) => [String(r.type), n(r.n)]));
  return {
    started: by.get("checkout_started") ?? 0, contact: by.get("checkout_contact_info_submitted") ?? 0, address: by.get("checkout_address_info_submitted") ?? 0,
    shipping: by.get("checkout_shipping_info_submitted") ?? 0, payment: by.get("payment_info_submitted") ?? 0, completed: by.get("checkout_completed") ?? 0,
    alerts: alerts.map((r) => ({ msg: String(r.msg ?? ""), hits: n(r.hits), sessions: n(r.sessions) })),
  };
}

// ---------------------------------------------------------------- sessions
export type SessionFilter = { range?: Range; device: Device; show?: string; page?: string | null; type?: string | null; el?: string | null; text?: string | null; msg?: string | null; visitorId?: string | null; sort?: string | null; limit?: number; offset?: number; exit?: string | null; stage?: number | null };
export type SessionRow = {
  id: string; visitorId: string; startedAt: Date; endedAt: Date; landingPage: string | null; exitPath: string | null; channel: string; campaign: string | null;
  device: string | null; browser: string | null; os: string | null; country: string | null; pageviews: number; engagedMs: number; maxStep: number; orderId: string | null;
  revenue: number | null; rageClicks: number; deadClicks: number; errors: number; recorded: boolean; replayBytes: number;
  /** Who it was, when we know: the customer on the visit's order, else the customer our tracking linked this browser to. */
  customerId?: string | null; who?: string | null; known?: boolean;
};

// Who a visit belongs to. In order: the customer on the order this visit placed, then the customer our own
// tracking linked the browser to (person id or email fingerprint), then the customer on any order placed from this browser.
const WHO_JOIN = Prisma.sql`
  LEFT JOIN "Visitor" wv ON wv.id = s."visitorId"
  LEFT JOIN "Person" wp ON wp.id = wv."personId"
  LEFT JOIN LATERAL (
    SELECT c.id, c."firstName", c."lastName", c.email FROM (
      SELECT o."customerId" cid, 1 pr FROM "Order" o WHERE o.id = s."orderId"
      UNION ALL SELECT wp."customerId", 2 WHERE wp."customerId" IS NOT NULL
      UNION ALL SELECT c2.id, 3 FROM "Customer" c2 WHERE wp."emailHash" IS NOT NULL AND c2."emailHash" = wp."emailHash"
      UNION ALL SELECT o2."customerId", 4 FROM "Order" o2 WHERE o2."visitorId" = s."visitorId"
    ) k JOIN "Customer" c ON c.id = k.cid ORDER BY k.pr, c."ordersCount" DESC LIMIT 1) wc ON true`;
const WHO_COLS = Prisma.sql`wc.id "customerId", NULLIF(TRIM(CONCAT_WS(' ', wc."firstName", wc."lastName")), '') "whoName", wc.email "whoEmail", (wp."emailHash" IS NOT NULL OR wc.id IS NOT NULL) known`;
export type Who = { customerId: string | null; who: string | null; known: boolean };
/** Who each visit was, by visit id (only visits we know something about are in the map). */
export async function sessionWho(ids: string[]) {
  const out = new Map<string, Who>();
  if (!ids.length) return out;
  const rows = await timedSql<Row>`SELECT s.id, ${WHO_COLS} FROM "WebSession" s ${WHO_JOIN} WHERE s.id IN (${Prisma.join(ids)})`;
  for (const r of rows) {
    if (!r.known && !r.customerId) continue;
    out.set(String(r.id), { customerId: (r.customerId as string | null) ?? null, who: (r.whoName as string | null) || (r.whoEmail as string | null) || null, known: Boolean(r.known) });
  }
  return out;
}
export const STRIP_TYPES = ["page_view", "click", "add_to_cart", "rage_click", "dead_click", "search_submitted", "checkout_started", "checkout_completed", "remove_from_cart"];

function sessionWhere(f: SessionFilter) {
  const parts: Prisma.Sql[] = [HUMAN];
  if (f.range) parts.push(inRange(f.range));
  if (f.device !== "all") parts.push(f.device === "mobile" ? Prisma.sql`s.device IN ('mobile','tablet')` : Prisma.sql`s.device = 'desktop'`);
  if (f.visitorId) parts.push(Prisma.sql`s."visitorId" = ${f.visitorId}`);
  switch (f.show) {
    case "recorded": parts.push(Prisma.sql`r."sessionId" IS NOT NULL`); break;
    case "rage": parts.push(Prisma.sql`s."rageClicks" > 0`); break;
    case "dead": parts.push(Prisma.sql`s."deadClicks" > 0`); break;
    case "cart": parts.push(Prisma.sql`s."maxStep" >= 4 AND s."maxStep" < 6`); break;
    case "checkout": parts.push(Prisma.sql`s."maxStep" >= 6 AND s."maxStep" < 10`); break;
    case "purchased": parts.push(Prisma.sql`s."maxStep" >= 10`); break;
    case "bounced": parts.push(Prisma.sql`s.pageviews <= 1 AND s."engagedMs" < 10000`); break;
    case "long": parts.push(Prisma.sql`s."engagedMs" >= 120000`); break;
    case "suggested": parts.push(SUGGESTED_SQL); break;
    case "analyzed": parts.push(ANALYZED_SQL); break;
  }
  if (f.exit) parts.push(Prisma.sql`COALESCE(s."exitPath", s."landingPage", '/') = ${f.exit}`);
  if (f.stage != null && f.stage >= 0 && f.stage < STAGE_MIN_STEP.length) {
    parts.push(Prisma.sql`s."maxStep" >= ${STAGE_MIN_STEP[f.stage]}`);
    if (f.stage < STAGE_MIN_STEP.length - 1) parts.push(Prisma.sql`s."maxStep" < ${STAGE_MIN_STEP[f.stage + 1]}`);
  }
  if (f.type && ["rage_click", "dead_click", "js_error", "click"].includes(f.type)) {
    const conds: Prisma.Sql[] = [Prisma.sql`x."sessionId" = s.id`, Prisma.sql`x.type = ${f.type}`];
    if (f.page) conds.push(Prisma.sql`x.path = ${f.page}`);
    if (f.el) conds.push(Prisma.sql`x.props->>'el' = ${f.el}`);
    if (f.text != null) conds.push(Prisma.sql`COALESCE(x.props->>'text', '') = ${f.text}`);
    if (f.msg) conds.push(Prisma.sql`regexp_replace(x.props->>'msg', '^Uncaught ', '') = ${f.msg}`);
    parts.push(Prisma.sql`EXISTS (SELECT 1 FROM "Event" x WHERE ${Prisma.join(conds, " AND ")})`);
  } else if (f.page) {
    parts.push(Prisma.sql`EXISTS (SELECT 1 FROM "Event" x WHERE x."sessionId" = s.id AND x.type = 'page_view' AND x.path = ${f.page})`);
  }
  return Prisma.join(parts, " AND ");
}

export async function sessionList(f: SessionFilter) {
  const where = sessionWhere(f);
  const order = f.show === "suggested" && !f.sort ? Prisma.sql`${FLAG_SCORE_SQL} DESC, s."startedAt" DESC` : f.sort === "frustrated" ? Prisma.sql`(s."rageClicks" * 3 + s."deadClicks") DESC, s."startedAt" DESC` : f.sort === "longest" ? Prisma.sql`s."engagedMs" DESC` : Prisma.sql`s."startedAt" DESC`;
  const [rows, [c]] = await Promise.all([
    timedSql<Row>`
      SELECT s.*, (r."sessionId" IS NOT NULL) recorded, COALESCE(r.bytes, 0) "replayBytes"
        FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id WHERE ${where} ORDER BY ${order} LIMIT ${f.limit ?? 40} OFFSET ${f.offset ?? 0}`,
    timedSql<Row>`SELECT COUNT(*)::int n, COUNT(r."sessionId")::int recorded FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id WHERE ${where}`,
  ]);
  const who = await sessionWho(rows.map((r) => String(r.id)));
  const sessions = rows.map((r) => ({ ...r, ...who.get(String(r.id)), revenue: r.revenue == null ? null : n(r.revenue), replayBytes: n(r.replayBytes), recorded: Boolean(r.recorded) })) as unknown as SessionRow[];
  const [strips, marks] = await Promise.all([sessionStrips(sessions.map((s) => s.id)), sessionMarks(sessions.filter((s) => s.recorded).map((s) => s.id))]);
  return { sessions, strips, marks, total: n(c.n), recorded: n(c.recorded) };
}

export type StripEvent = { t: number; type: string };
export async function sessionStrips(ids: string[]) {
  const out = new Map<string, StripEvent[]>();
  if (!ids.length) return out;
  const evs = await prisma.event.findMany({ where: { sessionId: { in: ids }, type: { in: STRIP_TYPES } }, select: { sessionId: true, ts: true, type: true }, orderBy: { ts: "asc" }, take: 20000 });
  for (const e of evs) { const a = out.get(e.sessionId) ?? []; a.push({ t: e.ts.getTime(), type: e.type }); out.set(e.sessionId, a); }
  return out;
}

/** Why a visit has no video, in plain words, from what the visit's pages reported (web_vitals carries
 *  rec, skip and, since 2026-12-16, rs = how far the recorder got). Null when it was recorded. */
export async function noVideoWhy(s: { id: string; recorded: boolean; startedAt: Date | string }): Promise<string | null> {
  if (s.recorded) return null;
  const t = new Date(s.startedAt).getTime();
  // 2026-12-16 the new theme went live without our tracking line until it was added back
  const gap = t >= Date.parse("2026-12-16T15:55:00Z") && t < Date.parse("2026-12-16T17:21:00Z") ? " This one falls in the hour the new theme ran without our tracking line (Dec 16, 11:00 AM to 12:20 PM ET)." : "";
  if (s.id.startsWith("ck")) return `Shopify's checkout told us about this order, but this shopper's time on the store wasn't tracked, so there is nothing to play.${gap || " Usually the shopper's browser blocked our script, or they came straight to checkout from a link."}`;
  const v = await prisma.event.findMany({ where: { sessionId: s.id, type: "web_vitals" }, select: { props: true }, take: 200 });
  const ps = v.map((e) => (e.props ?? {}) as Record<string, unknown>);
  if (!ps.length) return `None of this visit's pages reported back to us, so the recorder never ran. Usually the visit ended before our script finished loading, or the shopper's browser blocked it.${gap}`;
  if (ps.every((p) => p.rec == null)) return "This visit's pages were viewed before recording was switched on (Dec 14), so there is no video. Later activity, such as a purchase, can still be added to an older visit.";
  const rs = ps.map((p) => String(p.rs ?? (p.skip === "slow" ? "slow" : Number(p.rec) === 1 ? "run" : "wait")));
  const pt = ps.map((p) => Number(p.pt) || 0).filter((x) => x > 0);
  const longest = pt.length ? ` (the longest page was open ${Math.round(Math.max(...pt) / 1000)} s)` : "";
  if (rs.includes("slow")) return "An older phone with 2 GB of memory or less. Recording is skipped on those so the site stays fast for them.";
  if (rs.includes("run")) return "The recorder ran, but the page copy didn't reach us before the shopper left. This can happen when someone leaves a page within a second or two of the recorder starting.";
  if (rs.includes("blocked")) return "The shopper's browser or a blocker stopped the recorder from loading.";
  if (rs.includes("off")) return "Our server answered with the empty recorder (it does that for bots, or when recording is switched off).";
  if (rs.includes("net")) return `The shopper left while the recorder was still downloading${longest}.`;
  if (rs.every((x) => x === "hidden")) return "The page stayed in a background tab, so nothing was recorded.";
  return `The shopper left before the recorder started${longest}. It starts about 1 to 3 seconds after a page is usable.`;
}

export async function sessionDetail(id: string) {
  const [s] = await timedSql<Row>`SELECT s.*, (r."sessionId" IS NOT NULL) recorded, COALESCE(r.bytes, 0) "replayBytes", r."startedAt" "replayStart" FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id WHERE s.id = ${id}`;
  if (!s) return null;
  const events = await prisma.event.findMany({ where: { sessionId: id, type: { notIn: ["scroll", "web_vitals", "engaged", "identify", "session_start"] } }, orderBy: [{ ts: "asc" }, { id: "asc" }], take: 3000, select: { ts: true, type: true, path: true, props: true } });
  const [order, who] = await Promise.all([
    s.orderId ? prisma.order.findUnique({ where: { id: String(s.orderId) }, select: { id: true, name: true, netSales: true, totalSales: true, processedAt: true, customerOrderIndex: true, customerId: true, units: true, discountCodes: true, lines: { select: { title: true, quantity: true }, take: 12 } } }) : null,
    whoDetail(String(s.visitorId), id),
  ]);
  // Which of their orders this is, counted now: the stored index is only filled in later by the order sync.
  if (order?.customerId) {
    const k = await prisma.order.count({ where: { customerId: order.customerId, cancelledAt: null, test: false, processedAt: { lte: order.processedAt } } });
    order.customerOrderIndex = Math.max(1, k);
  }
  return { session: { ...s, ...who.short, revenue: s.revenue == null ? null : n(s.revenue), recorded: Boolean(s.recorded), replayBytes: n(s.replayBytes) } as unknown as SessionRow & { replayStart: Date | null }, events, order, who };
}

/** Everything we know about who a browser belongs to, for the top of a recording or a visitor page. */
export async function whoDetail(visitorId: string, sessionId?: string) {
  const [short, visitor] = await Promise.all([
    sessionId ? sessionWho([sessionId]).then((m) => m.get(sessionId) ?? null)
      : timedSql<Row>`SELECT s.id FROM "WebSession" s WHERE s."visitorId" = ${visitorId} ORDER BY s."orderId" IS NULL, s."startedAt" DESC LIMIT 1`.then(async ([r]) => (r ? (await sessionWho([String(r.id)])).get(String(r.id)) ?? null : null)),
    prisma.visitor.findUnique({ where: { id: visitorId }, select: { personId: true, person: { select: { emailHash: true, createdAt: true } } } }),
  ]);
  const [customer, browsers] = await Promise.all([
    short?.customerId ? prisma.customer.findUnique({ where: { id: short.customerId }, select: { id: true, firstName: true, lastName: true, email: true, phone: true, ordersCount: true, totalSpent: true, firstOrderAt: true, lastOrderAt: true, province: true, country: true } }) : null,
    visitor?.personId ? prisma.visitor.count({ where: { personId: visitor.personId } }) : 1,
  ]);
  return {
    short: short ?? { customerId: null, who: null, known: false },
    customer: customer ? { ...customer, name: [customer.firstName, customer.lastName].filter(Boolean).join(" ").trim() || null, totalSpent: n(customer.totalSpent) } : null,
    /** Our tracking knows their email (typed on the site, or from an email link) even if they never ordered. */
    knownEmail: Boolean(visitor?.person?.emailHash), knownSince: visitor?.person?.createdAt ?? null, browsers,
  };
}
export type WhoDetail = Awaited<ReturnType<typeof whoDetail>>;

// ---------------------------------------------------------------- visitors
export async function visitorList(range: Range, device: Device, show: string | null, limit = 50, offset = 0) {
  const b = utcBounds(range);
  const having = show === "customers" ? Prisma.sql`HAVING COUNT(s."orderId") > 0 OR MAX(s."maxStep") >= 10`
    : show === "returning" ? Prisma.sql`HAVING MIN(v."firstSeen") < ${b.gte} OR COUNT(*) > 1`
    : show === "frustrated" ? Prisma.sql`HAVING SUM(s."rageClicks") > 0`
    : show === "carts" ? Prisma.sql`HAVING MAX(s."maxStep") >= 4 AND MAX(s."maxStep") < 10` : Prisma.empty;
  const base = Prisma.sql`
    FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId" LEFT JOIN "Replay" r ON r."sessionId" = s.id
    WHERE ${inRange(range)} AND ${HUMAN} ${deviceSql(device)} GROUP BY s."visitorId" ${having}`;
  const [rows, [c]] = await Promise.all([
    timedSql<Row>`
      SELECT s."visitorId" id, MIN(v."firstSeen") "firstSeen", MAX(s."endedAt") "lastSeen", MAX(v."firstChannel") "firstChannel", bool_or(EXISTS (SELECT 1 FROM "Person" p WHERE p.id = v."personId" AND p."emailHash" IS NOT NULL)) known,
             COUNT(*)::int sessions, SUM(s.pageviews)::int pageviews, SUM(s."engagedMs")::float engaged, MAX(s."maxStep")::int step,
             SUM(s."rageClicks")::int rage, SUM(s."deadClicks")::int dead, COUNT(s."orderId")::int orders, COALESCE(SUM(s.revenue), 0)::float revenue,
             (array_agg(s.country ORDER BY s."startedAt" DESC))[1] country, (array_agg(s.device ORDER BY s."startedAt" DESC))[1] device,
             (array_agg(s.browser ORDER BY s."startedAt" DESC))[1] browser, (array_agg(s.os ORDER BY s."startedAt" DESC))[1] os,
             (array_agg(s.channel ORDER BY s."startedAt" DESC))[1] channel, COUNT(r."sessionId")::int recorded,
             array_agg(s."maxStep" ORDER BY s."startedAt") steps
      ${base} ORDER BY MAX(s."endedAt") DESC LIMIT ${limit} OFFSET ${offset}`,
    timedSql<Row>`SELECT COUNT(*)::int n FROM (SELECT 1 ${base}) q`,
  ]);
  return {
    total: n(c.n),
    visitors: rows.map((r) => ({
      id: String(r.id), firstSeen: r.firstSeen as Date, lastSeen: r.lastSeen as Date, firstChannel: (r.firstChannel as string) ?? null, known: Boolean(r.known),
      sessions: n(r.sessions), pageviews: n(r.pageviews), engagedMs: n(r.engaged), step: n(r.step), rage: n(r.rage), dead: n(r.dead), orders: n(r.orders), revenue: n(r.revenue),
      country: r.country as string | null, device: r.device as string | null, browser: r.browser as string | null, os: r.os as string | null, channel: String(r.channel ?? ""), recorded: n(r.recorded),
      steps: (r.steps as number[]) ?? [], isNew: (r.firstSeen as Date) >= b.gte,
    })),
  };
}

async function visitorMixNow(range: Range, device: Device) {
  const b = utcBounds(range);
  const where = Prisma.sql`${inRange(range)} AND ${HUMAN} ${deviceSql(device)}`;
  const [[t], countries, devices, hours] = await Promise.all([
    timedSql<Row>`
      SELECT COUNT(DISTINCT s."visitorId")::int visitors, COUNT(DISTINCT s."visitorId") FILTER (WHERE v."firstSeen" >= ${b.gte})::int fresh,
             COUNT(DISTINCT s."visitorId") FILTER (WHERE s."maxStep" >= 10)::int buyers, COUNT(DISTINCT s."visitorId") FILTER (WHERE s."maxStep" >= 4)::int carters,
             COUNT(DISTINCT s."visitorId") FILTER (WHERE EXISTS (SELECT 1 FROM "Person" p WHERE p.id = v."personId" AND p."emailHash" IS NOT NULL))::int known, COUNT(*)::int sessions
        FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId" WHERE ${where}`,
    timedSql<Row>`SELECT COALESCE(s.country, '??') k, COUNT(DISTINCT s."visitorId")::int n FROM "WebSession" s WHERE ${where} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
    timedSql<Row>`SELECT COALESCE(s.device, 'unknown') || ' · ' || COALESCE(s.browser, 'Other') k, COUNT(DISTINCT s."visitorId")::int n FROM "WebSession" s WHERE ${where} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
    timedSql<Row>`SELECT EXTRACT(HOUR FROM (s."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${process.env.STORE_TZ || "America/New_York"})::int h, COUNT(*)::int n FROM "WebSession" s WHERE ${where} GROUP BY 1 ORDER BY 1`,
  ]);
  const kv = (rows: Row[]) => rows.map((r) => ({ k: String(r.k), n: n(r.n) }));
  const byHour = Array.from({ length: 24 }, (_, h) => ({ h, n: n(hours.find((r) => n(r.h) === h)?.n) }));
  return { visitors: n(t.visitors), fresh: n(t.fresh), buyers: n(t.buyers), carters: n(t.carters), known: n(t.known), sessions: n(t.sessions), countries: kv(countries), devices: kv(devices), byHour };
}

export async function visitorDetail(id: string) {
  const v = await prisma.visitor.findUnique({ where: { id } });
  if (!v) return null;
  const { sessions, strips, marks } = await sessionList({ device: "all", visitorId: id, limit: 100 });
  const all = await prisma.webSession.findMany({ where: { visitorId: id }, select: { orderId: true } });
  const orderIds = all.map((s) => s.orderId).filter(Boolean) as string[];
  const orders = await prisma.order.findMany({ where: { OR: [{ visitorId: id }, ...(orderIds.length ? [{ id: { in: orderIds } }] : [])] }, select: { id: true, name: true, processedAt: true, netSales: true }, orderBy: { processedAt: "desc" }, take: 20 });
  const who = await whoDetail(id);
  return { visitor: v, sessions, strips, marks, orders, who };
}

// ---------------------------------------------------------------- heat maps
async function heatPagesNow(range: Range) {
  const rows = await timedSql<Row>`
    SELECT e.path, COUNT(*) FILTER (WHERE e.type = 'page_view')::int views, COUNT(*) FILTER (WHERE e.type = 'click' AND e.props ? 'x')::int clicks,
           COUNT(*) FILTER (WHERE e.type = 'rage_click')::int rage, COUNT(*) FILTER (WHERE e.type = 'dead_click')::int dead
      FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
     WHERE e.type IN ('page_view','click','rage_click','dead_click') AND e.path IS NOT NULL AND ${evRange(range)} AND ${HUMAN}
     GROUP BY 1 ORDER BY 2 DESC LIMIT 40`;
  return rows.map((r) => ({ path: String(r.path), views: n(r.views), clicks: n(r.clicks), rage: n(r.rage), dead: n(r.dead) }));
}

export type HeatPoint = { s: string | null; fx: number; fy: number; x: number; y: number; dw: number; dh: number };
async function heatDataNow(range: Range, path: string, device: "desktop" | "mobile", mode: "click" | "rage_click" | "dead_click") {
  const narrow = device === "mobile" ? Prisma.sql`(e.props->>'vw')::int < 768` : Prisma.sql`(e.props->>'vw')::int >= 768`;
  const where = Prisma.sql`e.type = ${mode} AND e.path = ${path} AND ${evRange(range)} AND e.props ? 'x' AND ${narrow} AND ${HUMAN}`;
  const [pts, top, [tot], reach] = await Promise.all([
    timedSql<Row>`SELECT e.props FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId" WHERE ${where} ORDER BY e.id DESC LIMIT 8000`,
    timedSql<Row>`
      SELECT e.props->>'el' el, COALESCE(e.props->>'text', '') txt, MAX(e.props->>'sel') sel, MAX(e.props->>'href') href, COUNT(*)::int n, COUNT(DISTINCT e."sessionId")::int sessions
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId" WHERE ${where} GROUP BY 1, 2 ORDER BY 5 DESC LIMIT 15`,
    timedSql<Row>`
      SELECT COUNT(*) FILTER (WHERE e.type = ${mode} AND e.props ? 'x' AND ${narrow})::int clicks,
             COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'page_view')::int views
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.path = ${path} AND e.type IN ('page_view', ${mode}) AND ${evRange(range)} AND ${HUMAN} AND ${device === "mobile" ? Prisma.sql`s.device IN ('mobile','tablet')` : Prisma.sql`s.device = 'desktop'`}`,
    timedSql<Row>`
      SELECT LEAST(19, FLOOR(LEAST(1, CASE WHEN e.props->>'dh' IS NOT NULL AND (e.props->>'dh')::float > 0 THEN (e.props->>'maxY')::float / (e.props->>'dh')::float ELSE (e.props->>'scroll')::float / 100 END) * 20))::int b, COUNT(*)::int n
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type = 'page_hidden' AND e.path = ${path} AND ${evRange(range)} AND ${HUMAN} AND ${device === "mobile" ? Prisma.sql`s.device IN ('mobile','tablet')` : Prisma.sql`s.device = 'desktop'`}
       GROUP BY 1`,
  ]);
  const points: HeatPoint[] = pts.map((r) => { const p = r.props as Record<string, unknown>; return { s: (p.sel as string) ?? null, fx: n(p.fx), fy: n(p.fy), x: n(p.x), y: n(p.y), dw: n(p.dw), dh: n(p.dh) }; });
  // share of visitors who got at least as far as each 5% slice of the page
  const hist = Array.from({ length: 20 }, (_, i) => n(reach.find((r) => n(r.b) === i)?.n));
  const total = hist.reduce((a, b) => a + b, 0);
  let left = total;
  const reached = hist.map((h) => { const v = total ? left / total : 0; left -= h; return v; });
  return {
    points, total: n(tot.clicks), views: n(tot.views), reached, reachSamples: total,
    top: top.map((r) => ({ el: String(r.el ?? ""), text: String(r.txt ?? ""), sel: (r.sel as string) ?? null, href: (r.href as string) ?? null, n: n(r.n), sessions: n(r.sessions) })),
  };
}

// ---------------------------------------------------------------- friction
async function frictionGroupsNow(range: Range, device: Device) {
  const rows = await timedSql<Row>`
    SELECT e.type, e.props->>'el' el, COALESCE(e.props->>'text', '') txt, COUNT(*)::int hits, COUNT(DISTINCT e."sessionId")::int sessions,
           COUNT(DISTINCT e."sessionId") FILTER (WHERE s."maxStep" >= 10)::int purchases, COUNT(DISTINCT e."sessionId") FILTER (WHERE r."sessionId" IS NOT NULL)::int recorded,
           COUNT(DISTINCT e.path)::int pages, mode() WITHIN GROUP (ORDER BY e.path) path,
           COUNT(*) FILTER (WHERE s.device IN ('mobile','tablet'))::int mobile, COUNT(*) FILTER (WHERE e.props->>'resp' = '0')::int silent
      FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId" LEFT JOIN "Replay" r ON r."sessionId" = s.id
     WHERE e.type IN ('rage_click','dead_click') AND ${evRange(range)} AND ${HUMAN} ${deviceSql(device)}
     GROUP BY 1, 2, 3 ORDER BY 5 DESC LIMIT 80`;
  return rows.map((r) => ({
    type: String(r.type) as "rage_click" | "dead_click", el: String(r.el ?? ""), text: String(r.txt ?? ""), hits: n(r.hits), sessions: n(r.sessions), purchases: n(r.purchases),
    recorded: n(r.recorded), pages: n(r.pages), path: String(r.path ?? ""), mobile: n(r.mobile), silent: n(r.silent),
  }));
}

async function errorGroupsNow(range: Range, device: Device) {
  const rows = await timedSql<Row>`
    SELECT regexp_replace(e.props->>'msg', '^Uncaught ', '') msg, MAX(regexp_replace(split_part(e.props->>'src', '?', 1), '^.*/', '')) file,
           COUNT(*)::int hits, COUNT(DISTINCT e."sessionId")::int sessions, COUNT(DISTINCT e.path)::int pages, MIN(e.ts) first, MAX(e.ts) last,
           COUNT(*) FILTER (WHERE e.props ? 'afterClick')::int "afterClick", MAX(e.props->>'afterClick') "clickEl",
           COUNT(DISTINCT e."sessionId") FILTER (WHERE s."maxStep" >= 10)::int purchases, COUNT(DISTINCT e."sessionId") FILTER (WHERE r."sessionId" IS NOT NULL)::int recorded
      FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId" LEFT JOIN "Replay" r ON r."sessionId" = s.id
     WHERE e.type = 'js_error' AND COALESCE(e.props->>'src', '') <> 'checkout_alert' AND ${evRange(range)} AND ${HUMAN} ${deviceSql(device)}
     GROUP BY 1 ORDER BY 4 DESC LIMIT 25`;
  return rows.map((r) => ({
    msg: String(r.msg ?? ""), file: String(r.file ?? ""), hits: n(r.hits), sessions: n(r.sessions), pages: n(r.pages), first: r.first as Date, last: r.last as Date,
    afterClick: n(r.afterClick), clickEl: (r.clickEl as string) ?? null, purchases: n(r.purchases), recorded: n(r.recorded),
  }));
}

async function frictionDailyNow(range: Range, device: Device) {
  const rows = await timedSql<Row>`
    SELECT ${dayOf(Prisma.sql`e.ts`)} AS day, COUNT(*) FILTER (WHERE e.type = 'rage_click')::int rage, COUNT(*) FILTER (WHERE e.type = 'dead_click')::int dead
      FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
     WHERE e.type IN ('rage_click','dead_click') AND ${evRange(range)} AND ${HUMAN} ${deviceSql(device)} GROUP BY 1 ORDER BY 1`;
  return rows.map((r) => ({ day: String(r.day), rage: n(r.rage), dead: n(r.dead) }));
}

// ---------------------------------------------------------------- speed
export const VITALS = {
  lcp: { label: "Main content shows", unit: "ms", good: 2500, poor: 4000, hint: "Largest Contentful Paint: when the biggest thing on the page (usually the main image) appears." },
  inp: { label: "Reaction to taps and clicks", unit: "ms", good: 200, poor: 500, hint: "Interaction to Next Paint: how long the page takes to react after someone taps or clicks." },
  cls: { label: "Page jumping around", unit: "", good: 0.1, poor: 0.25, hint: "Cumulative Layout Shift: how much the layout moves while loading. Lower is steadier." },
  ttfb: { label: "Server response", unit: "ms", good: 800, poor: 1800, hint: "Time to first byte: how long Shopify takes to start sending the page." },
} as const;
export type Vital = keyof typeof VITALS;

async function speedNow(range: Range, device: Device) {
  const where = Prisma.sql`e.type = 'web_vitals' AND ${evRange(range)} AND ${HUMAN} ${deviceSql(device)}`;
  const from = Prisma.sql`FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"`;
  const shares = (k: Vital) => Prisma.sql`
    percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>${k})::float) FILTER (WHERE e.props->>${k} IS NOT NULL) ${Prisma.raw(`"${k}_p75"`)},
    COUNT(*) FILTER (WHERE (e.props->>${k})::float <= ${VITALS[k].good})::int ${Prisma.raw(`"${k}_good"`)},
    COUNT(*) FILTER (WHERE (e.props->>${k})::float > ${VITALS[k].good} AND (e.props->>${k})::float <= ${VITALS[k].poor})::int ${Prisma.raw(`"${k}_mid"`)},
    COUNT(*) FILTER (WHERE (e.props->>${k})::float > ${VITALS[k].poor})::int ${Prisma.raw(`"${k}_poor"`)}`;
  const cols = Prisma.join((Object.keys(VITALS) as Vital[]).map(shares), ", ");
  const [[all], byDevice, pages, buckets] = await Promise.all([
    timedSql<Row>`SELECT COUNT(*)::int samples, ${cols} ${from} WHERE ${where}`,
    timedSql<Row>`SELECT CASE WHEN s.device = 'desktop' THEN 'Desktop' ELSE 'Mobile' END k, COUNT(*)::int samples, ${cols} ${from} WHERE ${where} GROUP BY 1 ORDER BY 2 DESC`,
    timedSql<Row>`
      SELECT e.path, COUNT(*)::int samples, percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>'lcp')::float) lcp, percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>'inp')::float) inp,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>'cls')::float) cls, percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>'ttfb')::float) ttfb
        ${from} WHERE ${where} AND e.props->>'lcp' IS NOT NULL GROUP BY 1 HAVING COUNT(*) >= 5 ORDER BY 3 DESC LIMIT 15`,
    timedSql<Row>`
      WITH f AS (SELECT DISTINCT ON (e."sessionId") e."sessionId", (e.props->>'lcp')::float lcp, s."maxStep" step, s.pageviews pv, s."engagedMs" eng
                   ${from} WHERE ${where} AND e.props->>'lcp' IS NOT NULL ORDER BY e."sessionId", e.ts)
      SELECT CASE WHEN lcp <= 1500 THEN 0 WHEN lcp <= 2500 THEN 1 WHEN lcp <= 4000 THEN 2 WHEN lcp <= 6000 THEN 3 ELSE 4 END b, COUNT(*)::int sessions,
             COUNT(*) FILTER (WHERE step >= 4)::int carts, COUNT(*) FILTER (WHERE step >= 10)::int purchases, COUNT(*) FILTER (WHERE pv <= 1 AND eng < 10000)::int bounces
        FROM f GROUP BY 1 ORDER BY 1`,
  ]);
  const pack = (r: Row) => Object.fromEntries((Object.keys(VITALS) as Vital[]).map((k) => [k, { p75: r?.[`${k}_p75`] == null ? null : n(r[`${k}_p75`]), good: n(r?.[`${k}_good`]), mid: n(r?.[`${k}_mid`]), poor: n(r?.[`${k}_poor`]) }])) as Record<Vital, { p75: number | null; good: number; mid: number; poor: number }>;
  const LABELS = ["Under 1.5s", "1.5 to 2.5s", "2.5 to 4s", "4 to 6s", "Over 6s"];
  return {
    samples: n(all?.samples), all: pack(all), byDevice: byDevice.map((r) => ({ k: String(r.k), samples: n(r.samples), v: pack(r) })),
    pages: pages.map((r) => ({ path: String(r.path), samples: n(r.samples), lcp: n(r.lcp), inp: r.inp == null ? null : n(r.inp), cls: r.cls == null ? null : n(r.cls), ttfb: r.ttfb == null ? null : n(r.ttfb) })),
    buckets: LABELS.map((label, i) => { const r = buckets.find((x) => n(x.b) === i); return { label, sessions: n(r?.sessions), carts: n(r?.carts), purchases: n(r?.purchases), bounces: n(r?.bounces) }; }),
  };
}

// ---------------------------------------------------------------- kept warm
// The summary reports above read every visit and click in the date range, which takes the small database a second or more
// each. They are reused for up to a minute and re-read in the background while someone has the page open (see hot()),
// so the website pages open from memory. Lists of single visits and visitor pages are always read fresh.
const SITE_TTL = 60_000;
const warm = <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R>) =>
  (...a: A): Promise<R> => hot(`site:${name}:${JSON.stringify(a)}`, SITE_TTL, () => fn(...a));
export const overview = warm("overview", overviewNow);
export const lastPagesAtStage = warm("lastPagesAtStage", lastPagesAtStageNow);
export const exitPages = warm("exitPages", exitPagesNow);
export const pageFlow = warm("pageFlow", pageFlowNow);
export const pageHealth = warm("pageHealth", pageHealthNow);
export const checkoutSteps = warm("checkoutSteps", checkoutStepsNow);
export const visitorMix = warm("visitorMix", visitorMixNow);
export const heatPages = warm("heatPages", heatPagesNow);
export const heatData = warm("heatData", heatDataNow);
export const frictionGroups = warm("frictionGroups", frictionGroupsNow);
export const errorGroups = warm("errorGroups", errorGroupsNow);
export const frictionDaily = warm("frictionDaily", frictionDailyNow);
export const speed = warm("speed", speedNow);
