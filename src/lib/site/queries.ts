// Queries behind the website health pages. Everything is limited to real
// visitors (see HUMAN) inside the selected date range.
import { seenPageSql } from "./pages";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { hot, timedSql } from "../timed";
import { STORE_TZ, utcBounds, type Range } from "../tz";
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
export type SessionFilter = { range?: Range; device: Device; show?: string; page?: string | null; type?: string | null; el?: string | null; text?: string | null; msg?: string | null; visitorId?: string | null; sort?: string | null; limit?: number; offset?: number; exit?: string | null; stage?: number | null; /** Opened this page type or page (lib/site/pages.ts seenPageSql). */ seen?: string | null } & Partial<RecFilters>;

// ---- Recordings page filters: every fact we keep about a visit, one dropdown each, kept in the address ----
type Choice = { label: string; sql: Prisma.Sql };
const ev = (types: string[]) => Prisma.sql`EXISTS (SELECT 1 FROM "Event" x WHERE x."sessionId" = s.id AND x.type IN (${Prisma.join(types)}))`;
const HOUR = Prisma.sql`EXTRACT(HOUR FROM (s."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})`;
const hours = (a: number, b: number) => Prisma.sql`${HOUR} >= ${a} AND ${HOUR} < ${b}`;
/** Filters with a fixed list of choices. */
export const FIXED = {
  go: { label: "Got as far as", choices: {
    browse: { label: "Only browsed (no product viewed)", sql: Prisma.sql`s."maxStep" < 3 AND s."orderId" IS NULL` },
    product: { label: "Viewed a product, no cart", sql: Prisma.sql`s."maxStep" = 3 AND s."orderId" IS NULL` },
    cart: { label: "Added to cart, no checkout", sql: Prisma.sql`s."maxStep" IN (4, 5) AND s."orderId" IS NULL` },
    checkout: { label: "Reached checkout, didn't buy", sql: Prisma.sql`s."maxStep" BETWEEN 6 AND 9 AND s."orderId" IS NULL` },
    anycart: { label: "Added to cart (any outcome)", sql: Prisma.sql`(s."maxStep" >= 4 OR s."orderId" IS NOT NULL)` },
    nobuy: { label: "Didn't buy", sql: Prisma.sql`s."maxStep" < 10 AND s."orderId" IS NULL` },
    bought: { label: "Bought", sql: Prisma.sql`(s."maxStep" >= 10 OR s."orderId" IS NOT NULL)` },
  } },
  who: { label: "Shopper", choices: {
    new: { label: "First visit", sql: Prisma.sql`NOT EXISTS (SELECT 1 FROM "WebSession" e WHERE e."visitorId" = s."visitorId" AND e."startedAt" < s."startedAt")` },
    returning: { label: "Came back", sql: Prisma.sql`EXISTS (SELECT 1 FROM "WebSession" e WHERE e."visitorId" = s."visitorId" AND e."startedAt" < s."startedAt")` },
    customer: { label: "Had bought before", sql: Prisma.sql`(EXISTS (SELECT 1 FROM "Order" o WHERE o."visitorId" = s."visitorId" AND o."processedAt" < s."startedAt")
      OR EXISTS (SELECT 1 FROM "Visitor" v JOIN "Person" p ON p.id = v."personId" JOIN "Customer" c ON c.id = p."customerId" OR c."emailHash" = p."emailHash" WHERE v.id = s."visitorId" AND c."firstOrderAt" < s."startedAt"))` },
    known: { label: "We know who they are", sql: Prisma.sql`(s."orderId" IS NOT NULL OR EXISTS (SELECT 1 FROM "Visitor" v JOIN "Person" p ON p.id = v."personId" WHERE v.id = s."visitorId" AND (p."emailHash" IS NOT NULL OR p."customerId" IS NOT NULL)))` },
    anon: { label: "Unknown shopper", sql: Prisma.sql`(s."orderId" IS NULL AND NOT EXISTS (SELECT 1 FROM "Visitor" v JOIN "Person" p ON p.id = v."personId" WHERE v.id = s."visitorId" AND (p."emailHash" IS NOT NULL OR p."customerId" IS NOT NULL)))` },
  } },
  did: { label: "Did", choices: {
    search: { label: "Searched", sql: ev(["search_submitted"]) },
    code: { label: "Used a discount code", sql: Prisma.sql`(${ev(["discount_tried"])} OR EXISTS (SELECT 1 FROM "Order" o WHERE o.id = s."orderId" AND cardinality(o."discountCodes") > 0)
      OR EXISTS (SELECT 1 FROM "ShopifyCheckout" k WHERE k."sessionId" = s.id AND cardinality(k."discountCodes") > 0))` },
    remove: { label: "Removed something from the cart", sql: ev(["remove_from_cart"]) },
    login: { label: "Logged in", sql: Prisma.sql`EXISTS (SELECT 1 FROM "Event" x WHERE x."sessionId" = s.id AND x.type = 'identify' AND x.props->>'form' = 'login')` },
    collection: { label: "Opened a collection", sql: ev(["collection_viewed"]) },
    adclick: { label: "Clicked an ad or email during the visit", sql: ev(["campaign_click"]) },
  } },
  prob: { label: "Problems", choices: {
    any: { label: "Any problem", sql: Prisma.sql`(s."rageClicks" > 0 OR s."deadClicks" > 0 OR s.errors > 0)` },
    rage: { label: "Rage clicks", sql: Prisma.sql`s."rageClicks" > 0` },
    dead: { label: "Dead clicks", sql: Prisma.sql`s."deadClicks" > 0` },
    error: { label: "Page errors", sql: Prisma.sql`s.errors > 0` },
    none: { label: "No problems", sql: Prisma.sql`s."rageClicks" = 0 AND s."deadClicks" = 0 AND s.errors = 0` },
  } },
  hr: { label: "Time of day", choices: {
    night: { label: "Night (12 to 6 AM)", sql: hours(0, 6) },
    morning: { label: "Morning (6 AM to 12 PM)", sql: hours(6, 12) },
    afternoon: { label: "Afternoon (12 to 6 PM)", sql: hours(12, 18) },
    evening: { label: "Evening (6 PM to 12 AM)", sql: hours(18, 24) },
  } },
  rec: { label: "Video", choices: {
    yes: { label: "Has a recording", sql: Prisma.sql`r."sessionId" IS NOT NULL` },
    no: { label: "No recording", sql: Prisma.sql`r."sessionId" IS NULL` },
  } },
} satisfies Record<string, { label: string; choices: Record<string, Choice> }>;
/** Filters whose choices come from the visits in the dates (with counts). */
const LANDING_PATH = Prisma.sql`split_part(COALESCE(s."landingPage", '/'), '?', 1)`;
const EXIT_PATH = Prisma.sql`split_part(COALESCE(s."exitPath", s."landingPage", '/'), '?', 1)`;
export const VALUED = {
  src: { label: "Came from", col: Prisma.sql`s.channel` },
  camp: { label: "Campaign", col: Prisma.sql`s.campaign` },
  prod: { label: "Viewed product", col: null },
  land: { label: "First page", col: LANDING_PATH },
  exitp: { label: "Last page", col: EXIT_PATH },
  cc: { label: "Country", col: Prisma.sql`COALESCE(s.country, '??')` },
  br: { label: "Browser", col: Prisma.sql`COALESCE(s.browser, 'Other')` },
  os: { label: "System", col: Prisma.sql`COALESCE(s.os, 'Other')` },
} as const;
/** Number filters: at least and/or at most (either can be left empty). Values in the address are in
 *  seconds (time), pages, or dollars. */
export const RANGES = {
  len: { label: "Time spent", unit: "time", col: Prisma.sql`s."engagedMs"`, scale: 1000 },
  pv: { label: "Pages viewed", unit: "count", col: Prisma.sql`s.pageviews`, scale: 1 },
  val: { label: "Order value", unit: "money", col: Prisma.sql`COALESCE(s.revenue, 0)`, scale: 1 },
} as const;
export type RangeKey = keyof typeof RANGES;
export type RangeValue = { min: number | null; max: number | null };
export type FixedKey = keyof typeof FIXED;
export type ValuedKey = keyof typeof VALUED;
export type RecFilters = { [K in FixedKey]: string | null } & { [K in ValuedKey]: string | null } & { ranges: Partial<Record<RangeKey, RangeValue>> };
export const REC_KEYS = [...Object.keys(FIXED), ...Object.keys(VALUED)] as (FixedKey | ValuedKey)[];

export function recFilters(get: (k: string) => string | null): RecFilters {
  const out = {} as RecFilters;
  for (const k of Object.keys(FIXED) as FixedKey[]) { const v = get(k); out[k] = v && Object.prototype.hasOwnProperty.call(FIXED[k].choices, v) ? v : null; }
  for (const k of Object.keys(VALUED) as ValuedKey[]) { const v = get(k); out[k] = v && v.length <= 300 && !/[\u0000-\u001f]/.test(v) ? v : null; }
  if (out.prod && !/^[a-z0-9][a-z0-9-]{0,200}$/i.test(out.prod)) out.prod = null;
  out.ranges = {};
  const num = (v: string | null) => { if (v == null || v.trim() === "") return null; const x = Number(v); return Number.isFinite(x) && x >= 0 && x < 1e9 ? x : null; };
  for (const k of Object.keys(RANGES) as RangeKey[]) {
    const min = num(get(`${k}min`)), max = num(get(`${k}max`));
    if (min != null || max != null) out.ranges[k] = { min, max };
  }
  return out;
}
export function choiceLabel(k: FixedKey, v: string): string {
  return (FIXED[k].choices as Record<string, Choice>)[v]?.label ?? v;
}

function recWhere(f: Partial<RecFilters>, skip?: string): Prisma.Sql[] {
  const w: Prisma.Sql[] = [];
  for (const k of Object.keys(FIXED) as FixedKey[]) {
    const v = f[k];
    if (v && k !== skip) { const c = (FIXED[k].choices as Record<string, Choice>)[v]; if (c) w.push(c.sql); }
  }
  for (const k of Object.keys(VALUED) as ValuedKey[]) {
    const v = f[k];
    if (!v || k === skip) continue;
    if (k === "prod") w.push(Prisma.sql`EXISTS (SELECT 1 FROM "Event" x WHERE x."sessionId" = s.id AND x.type = 'page_view' AND x.path ~ ${`/products/${v}(/|$)`})`);
    else if (k === "camp" && v === "(none)") w.push(Prisma.sql`s.campaign IS NULL`);
    else w.push(Prisma.sql`${VALUED[k].col!} = ${v}`);
  }
  for (const k of Object.keys(RANGES) as RangeKey[]) {
    const r = f.ranges?.[k];
    if (!r || k === skip) continue;
    const { col, scale } = RANGES[k];
    if (r.min != null) w.push(Prisma.sql`${col} >= ${r.min * scale}`);
    if (r.max != null) w.push(Prisma.sql`${col} <= ${r.max * scale}`);
  }
  return w;
}

/** Choices for the dropdowns that depend on the dates, each with how many visits it has once the
 *  other filters are applied (a dropdown leaves out its own filter, so its other rows stay visible). */
export async function recFilterOptions(range: Range, device: Device, f: Partial<RecFilters>, extra: Prisma.Sql[] = []) {
  const base = (skip: string) => Prisma.join([inRange(range), HUMAN, Prisma.sql`TRUE ${deviceSql(device)}`, ...extra, ...recWhere(f, skip)], " AND ");
  const FROM = Prisma.sql`FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id`;
  const keys = (Object.keys(VALUED) as ValuedKey[]).filter((k) => k !== "prod");
  const lists = await Promise.all(keys.map((k) => timedSql<Row>`SELECT ${k === "camp" ? Prisma.sql`COALESCE(s.campaign, '(none)')` : VALUED[k].col!} k, COUNT(*)::int n ${FROM} WHERE ${base(k)} GROUP BY 1 ORDER BY 2 DESC LIMIT 40`));
  const prod = await timedSql<Row>`SELECT substring(x.path from '/products/([^/?]+)') k, COUNT(DISTINCT s.id)::int n ${FROM} JOIN "Event" x ON x."sessionId" = s.id AND x.type = 'page_view' AND x.path LIKE '%/products/%'
       WHERE ${base("prod")} GROUP BY 1 HAVING substring(x.path from '/products/([^/?]+)') IS NOT NULL ORDER BY 2 DESC LIMIT 60`;
  const handles = prod.map((r) => String(r.k));
  const titles = new Map((handles.length ? await prisma.product.findMany({ where: { handle: { in: handles } }, select: { handle: true, title: true } }) : []).map((p) => [p.handle ?? "", p.title]));
  const out = {} as Record<ValuedKey, { key: string; n: number; label?: string }[]>;
  keys.forEach((k, i) => { out[k] = lists[i].map((r) => ({ key: String(r.k), n: n(r.n) })); });
  out.prod = prod.map((r) => ({ key: String(r.k), n: n(r.n), label: titles.get(String(r.k)) ?? String(r.k).replace(/-/g, " ") }));
  return out;
}
/** The campaign and ad group of a paid visit, by name: from Google's record of the click (gclid), else the
 *  campaign / content ids in the link tags (Google's Shopping links carry ids, not names). Needs WebSession as s. */
export const AD_NAME_COLS = Prisma.sql`ce.id "campaignKey", ce.name "campaignName", ae.id "adGroupKey", ae.name "adGroupName"`;
export const AD_NAME_JOIN = Prisma.sql`
  LEFT JOIN "GoogleAdClick" gac ON s."clickIdType" = 'gclid' AND gac.gclid = s."clickId"
  LEFT JOIN LATERAL (SELECT e.id, e.name FROM "AdEntity" e WHERE right(s.channel, 5) = '_paid'
      AND e.id IN (replace(s.channel, '_paid', '') || ':campaign:' || gac."campaignId", replace(s.channel, '_paid', '') || ':campaign:' || s.campaign)
    ORDER BY (e.id = replace(s.channel, '_paid', '') || ':campaign:' || gac."campaignId") DESC NULLS LAST LIMIT 1) ce ON TRUE
  LEFT JOIN LATERAL (SELECT e.id, e.name FROM "AdEntity" e WHERE right(s.channel, 5) = '_paid'
      AND e.id IN (replace(s.channel, '_paid', '') || ':adset:' || gac."adGroupId", replace(s.channel, '_paid', '') || ':adset:' || s.content)
    ORDER BY (e.id = replace(s.channel, '_paid', '') || ':adset:' || gac."adGroupId") DESC NULLS LAST LIMIT 1) ae ON TRUE`;

export type SessionRow = {
  id: string; visitorId: string; startedAt: Date; endedAt: Date; landingPage: string | null; exitPath: string | null; channel: string; campaign: string | null;
  device: string | null; browser: string | null; os: string | null; country: string | null; pageviews: number; engagedMs: number; maxStep: number; orderId: string | null;
  revenue: number | null; rageClicks: number; deadClicks: number; errors: number; recorded: boolean; replayBytes: number;
  /** Chance the visit is a bot, 1-99, and why (lib/bot-score.ts). Null until scored. */
  botScore?: number | null; botWhy?: string[] | null;
  /** Who it was, when we know: the customer on the visit's order, else the customer our tracking linked this browser to. */
  customerId?: string | null; who?: string | null; known?: boolean;
  /** What they searched on Google, when worked out (VisitSearch). */
  searchTerms?: { q: string; clicks: number }[] | null; searchExact?: boolean | null; searchKeyword?: string | null;
  /** Paid visits: campaign and ad group names and their dashboard keys (AD_NAME_JOIN). */
  campaignKey?: string | null; campaignName?: string | null; adGroupKey?: string | null; adGroupName?: string | null;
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
  // "Likely bots" shows the visits left out as bots (to check them); every other view shows people only.
  const parts: Prisma.Sql[] = [f.show === "bots" ? Prisma.sql`s."isBot" AND s.internal IS NULL` : HUMAN];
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
    case "nobuy": parts.push(Prisma.sql`s."maxStep" < 10 AND s."orderId" IS NULL`); break;
    case "bounced": parts.push(Prisma.sql`s.pageviews <= 1 AND s."engagedMs" < 10000`); break;
    case "long": parts.push(Prisma.sql`s."engagedMs" >= 120000`); break;
    case "suggested": parts.push(SUGGESTED_SQL); break;
    case "analyzed": parts.push(ANALYZED_SQL); break;
  }
  parts.push(...recWhere(f));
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
  if (f.seen) { const q = seenPageSql(f.seen); if (q) parts.push(q); }
  return Prisma.join(parts, " AND ");
}

export async function sessionList(f: SessionFilter) {
  const where = sessionWhere(f);
  const order = f.show === "suggested" && !f.sort ? Prisma.sql`${FLAG_SCORE_SQL} DESC, s."startedAt" DESC` : f.sort === "frustrated" ? Prisma.sql`(s."rageClicks" * 3 + s."deadClicks") DESC, s."startedAt" DESC` : f.sort === "longest" ? Prisma.sql`s."engagedMs" DESC` : Prisma.sql`s."startedAt" DESC`;
  const [rows, [c]] = await Promise.all([
    timedSql<Row>`
      SELECT s.*, (r."sessionId" IS NOT NULL) recorded, COALESCE(r.bytes, 0) "replayBytes", vs.terms "searchTerms", vs.exact "searchExact", vs.keyword "searchKeyword", ${AD_NAME_COLS}
        FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id LEFT JOIN "VisitSearch" vs ON vs."sessionId" = s.id ${AD_NAME_JOIN} WHERE ${where} ORDER BY ${order} LIMIT ${f.limit ?? 40} OFFSET ${f.offset ?? 0}`,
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
  const [s] = await timedSql<Row>`SELECT s.*, (r."sessionId" IS NOT NULL) recorded, COALESCE(r.bytes, 0) "replayBytes", vs.terms "searchTerms", vs.exact "searchExact", vs.keyword "searchKeyword", r."startedAt" "replayStart", ${AD_NAME_COLS} FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id LEFT JOIN "VisitSearch" vs ON vs."sessionId" = s.id ${AD_NAME_JOIN} WHERE s.id = ${id}`;
  if (!s) return null;
  const events = await prisma.event.findMany({ where: { sessionId: id, type: { notIn: ["scroll", "web_vitals", "engaged", "session_start"] } }, orderBy: [{ ts: "asc" }, { id: "asc" }], take: 3000, select: { ts: true, type: true, path: true, props: true } });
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
// The Visitors list and its breakdowns are in visitors.ts.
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
export const heatPages = warm("heatPages", heatPagesNow);
export const heatData = warm("heatData", heatDataNow);
export const frictionGroups = warm("frictionGroups", frictionGroupsNow);
export const errorGroups = warm("errorGroups", errorGroupsNow);
export const frictionDaily = warm("frictionDaily", frictionDailyNow);
export const speed = warm("speed", speedNow);

/** The Recordings filters as address parameters (null = not set), for links that keep them. */
export function recParams(f: RecFilters): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const k of [...Object.keys(FIXED), ...Object.keys(VALUED)] as (FixedKey | ValuedKey)[]) out[k] = f[k];
  for (const k of Object.keys(RANGES) as RangeKey[]) {
    const r = f.ranges[k];
    out[`${k}min`] = r?.min != null ? String(r.min) : null;
    out[`${k}max`] = r?.max != null ? String(r.max) : null;
  }
  return out;
}
