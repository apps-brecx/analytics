// Funnel and drop-off: where visitors stop, split by segment, plus the pages,
// products, searches and friction signals that explain it.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { utcBounds, STORE_TZ, type Range } from "./tz";
import { FUNNEL } from "./events";
import { channelLabel } from "./channels";
import { fmt } from "./format";
import { HUMAN, deviceSql, type Device } from "./site/common";
import { NP } from "./site/pages";

// Key hops shown in the segment table (indexes into FUNNEL / steps arrays).
export const HOPS: [number, number, string][] = [[0, 2, "Visit → product"], [2, 3, "Product → cart"], [3, 5, "Cart → checkout"], [5, 9, "Checkout → purchase"]];
const rate = (a: number, b: number) => (b ? a / b : 0);

export const SEGMENTS = { device: "Device", channel: "Channel", landing: "Landing page", visitor: "New vs returning", browser: "Browser", country: "Country" } as const;
export type Segment = keyof typeof SEGMENTS;

const segExpr: Record<Segment, Prisma.Sql> = {
  device: Prisma.sql`COALESCE(s.device, 'unknown')`,
  channel: Prisma.sql`s.channel`,
  landing: Prisma.sql`COALESCE(split_part(s."landingPage", '?', 1), '/')`,
  visitor: Prisma.sql`CASE WHEN v."firstSeen" >= s."startedAt" - interval '1 minute' THEN 'New' ELSE 'Returning' END`,
  browser: Prisma.sql`COALESCE(s.browser, 'unknown')`,
  country: Prisma.sql`COALESCE(s.country, 'unknown')`,
};

const stepCols = Prisma.raw(FUNNEL.map((f) => `COUNT(*) FILTER (WHERE s."maxStep" >= ${f.step}) AS s${f.step}`).join(", "));
const n = (v: unknown) => (v == null ? 0 : Number(v));

export type FunnelRow = { key: string; steps: number[]; revenue: number };

function toRow(r: Record<string, unknown>): FunnelRow {
  return { key: String(r.key ?? "All"), steps: FUNNEL.map((f) => n(r[`s${f.step}`])), revenue: n(r.revenue) };
}

export async function funnel(range: Range, segment?: Segment, limit = 12): Promise<FunnelRow[]> {
  const b = utcBounds(range);
  const key = segment ? segExpr[segment] : Prisma.sql`'All'`;
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT ${key} AS key, ${stepCols}, COALESCE(SUM(COALESCE(s.revenue, o."netSales")), 0) revenue
      FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId" LEFT JOIN "Order" o ON o.id = s."orderId"
     WHERE s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND NOT s."isBot"
     GROUP BY 1 ORDER BY s1 DESC LIMIT ${limit}`;
  return rows.map(toRow);
}

/** The step with the biggest loss for a row, as {from, to, lost share}. */
export function worstDrop(steps: number[]) {
  let worst = { i: 0, rate: 0 };
  for (let i = 1; i < steps.length; i++) {
    const lost = steps[i - 1] ? 1 - steps[i] / steps[i - 1] : 0;
    if (lost > worst.rate) worst = { i, rate: lost };
  }
  return { from: FUNNEL[worst.i - 1]?.label, to: FUNNEL[worst.i]?.label, rate: worst.rate, index: worst.i };
}

export async function visitorsVsBuyers(range: Range) {
  const b = utcBounds(range);
  const [r] = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT COUNT(DISTINCT s."visitorId") visitors,
           COUNT(DISTINCT s."visitorId") FILTER (WHERE s."orderId" IS NOT NULL OR s."maxStep" >= 10) buyers,
           COUNT(DISTINCT s."visitorId") FILTER (WHERE v."firstSeen" >= ${b.gte}) "newVisitors",
           COUNT(DISTINCT s."visitorId") FILTER (WHERE v."firstSeen" >= ${b.gte} AND (s."orderId" IS NOT NULL OR s."maxStep" >= 10)) "newBuyers",
           COUNT(*) sessions,
           COUNT(*) FILTER (WHERE s.pageviews <= 1 AND s."engagedMs" < 10000) bounces,
           COUNT(DISTINCT s."visitorId") FILTER (WHERE s."maxStep" >= 4) carters,
           COUNT(DISTINCT s."visitorId") FILTER (WHERE s."maxStep" >= 6) checkouters
      FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId"
     WHERE s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND NOT s."isBot"`;
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, n(v)])) as Record<string, number>;
}

export async function dailyConversion(range: Range) {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<{ day: string; sessions: unknown; atc: unknown; checkout: unknown; purchases: unknown }[]>`
    SELECT to_char((s."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM-DD') AS day, COUNT(*) sessions,
           COUNT(*) FILTER (WHERE s."maxStep" >= 4) atc, COUNT(*) FILTER (WHERE s."maxStep" >= 6) checkout, COUNT(*) FILTER (WHERE s."maxStep" >= 10) purchases
      FROM "WebSession" s WHERE s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND NOT s."isBot" GROUP BY 1 ORDER BY 1`;
  return rows.map((r) => ({ day: r.day, sessions: n(r.sessions), atcRate: n(r.sessions) ? n(r.atc) / n(r.sessions) : 0, checkoutRate: n(r.sessions) ? n(r.checkout) / n(r.sessions) : 0, cvr: n(r.sessions) ? n(r.purchases) / n(r.sessions) : 0 }));
}

export async function productFunnel(range: Range) {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<{ productId: string; title: string | null; imageUrl: string | null; viewSessions: unknown; atcSessions: unknown; purchaseSessions: unknown }[]>`
    WITH v AS (
      SELECT e.props->>'productId' pid, e."sessionId", bool_or(e.type = 'add_to_cart') atc, bool_or(e.type = 'product_viewed') viewed
        FROM "Event" e WHERE e.ts >= ${b.gte} AND e.ts < ${b.lt} AND e.type IN ('product_viewed','add_to_cart') AND e.props->>'productId' IS NOT NULL
       GROUP BY 1, 2
    )
    SELECT v.pid "productId", p.title, p."imageUrl", COUNT(*) FILTER (WHERE v.viewed) "viewSessions", COUNT(*) FILTER (WHERE v.atc) "atcSessions",
           COUNT(*) FILTER (WHERE s."maxStep" >= 10) "purchaseSessions"
      FROM v LEFT JOIN "Product" p ON p.id = v.pid LEFT JOIN "WebSession" s ON s.id = v."sessionId"
     GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 40`;
  return rows.map((r) => ({ productId: r.productId, title: r.title ?? `Product ${r.productId}`, imageUrl: r.imageUrl, views: n(r.viewSessions), atc: n(r.atcSessions), purchases: n(r.purchaseSessions) }));
}

/** How visits did by the page they started on, that page named as on Website > Pages (no query, a product opened from a collection is the product). */
export async function landingPages(range: Range, device: Device = "all") {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT ${NP(Prisma.sql`regexp_replace(s."landingPage", '^https?://[^/]+', '')`)} page, COUNT(*) sessions,
           COUNT(*) FILTER (WHERE s.pageviews <= 1 AND s."engagedMs" < 10000) bounces,
           COUNT(*) FILTER (WHERE s."maxStep" >= 4) atc, COUNT(*) FILTER (WHERE s."maxStep" >= 10) purchases,
           COALESCE(SUM(COALESCE(s.revenue, o."netSales")), 0) revenue, AVG(s."engagedMs") engaged
      FROM "WebSession" s LEFT JOIN "Order" o ON o.id = s."orderId" WHERE s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND ${HUMAN} ${deviceSql(device)}
     GROUP BY 1 ORDER BY 2 DESC LIMIT 30`;
  return rows.map((r) => ({ page: String(r.page), sessions: n(r.sessions), bounces: n(r.bounces), atc: n(r.atc), purchases: n(r.purchases), revenue: n(r.revenue), engagedMs: n(r.engaged) }));
}

export async function searches(range: Range) {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT lower(trim(e.props->>'q')) q, COUNT(*) searches, COUNT(*) FILTER (WHERE (e.props->>'results')::int = 0) zero,
           COUNT(DISTINCT e."sessionId") FILTER (WHERE s."maxStep" >= 10) purchases, COUNT(DISTINCT e."sessionId") sessions
      FROM "Event" e LEFT JOIN "WebSession" s ON s.id = e."sessionId"
     WHERE e.type = 'search_submitted' AND e.ts >= ${b.gte} AND e.ts < ${b.lt} AND COALESCE(e.props->>'q','') <> ''
     GROUP BY 1 ORDER BY 2 DESC LIMIT 30`;
  return rows.map((r) => ({ q: String(r.q), searches: n(r.searches), zero: n(r.zero), sessions: n(r.sessions), purchases: n(r.purchases) }));
}

/** Rage clicks, dead clicks and JS errors, with how much worse those sessions convert. */
export async function friction(range: Range) {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT e.type, e.path, COALESCE(e.props->>'el', e.props->>'msg') what, MAX(COALESCE(e.props->>'text', e.props->>'src')) detail,
           COUNT(*) hits, COUNT(DISTINCT e."sessionId") sessions, COUNT(DISTINCT e."sessionId") FILTER (WHERE s."maxStep" >= 10) purchases
      FROM "Event" e LEFT JOIN "WebSession" s ON s.id = e."sessionId"
     WHERE e.type IN ('rage_click','dead_click','js_error') AND e.ts >= ${b.gte} AND e.ts < ${b.lt}
     GROUP BY 1, 2, 3 ORDER BY 6 DESC LIMIT 30`;
  return rows.map((r) => ({ type: String(r.type), path: r.path as string | null, what: r.what as string | null, detail: r.detail as string | null, hits: n(r.hits), sessions: n(r.sessions), purchases: n(r.purchases) }));
}

export function findLeaks(d: { all: FunnelRow; seg: FunnelRow[]; by: Segment; products: Awaited<ReturnType<typeof productFunnel>>; search: Awaited<ReturnType<typeof searches>>; fric: Awaited<ReturnType<typeof friction>>; landing: Awaited<ReturnType<typeof landingPages>>; overallHop: number[] }) {
  const out: { score: number; text: string }[] = [];
  const cvr = rate(d.all.steps[9], d.all.steps[0]);
  for (const r of d.seg) {
    HOPS.forEach(([a, b, label], j) => {
      if (r.steps[a] < 50) return;
      const v = rate(r.steps[b], r.steps[a]);
      if (v < d.overallHop[j] * 0.75) {
        const lost = (d.overallHop[j] - v) * r.steps[a];
        out.push({ score: lost, text: `${SEGMENTS[d.by]} "${d.by === "channel" ? channelLabel(r.key) : r.key}": only ${fmt(v, "pct")} go ${label.toLowerCase()} vs ${fmt(d.overallHop[j], "pct")} store-wide (about ${fmt(lost, "int")} sessions lost at this step).` });
      }
    });
  }
  const avgAtc = rate(d.products.reduce((s, x) => s + x.atc, 0), d.products.reduce((s, x) => s + x.views, 0));
  for (const p of d.products) if (p.views >= 50 && rate(p.atc, p.views) < avgAtc * 0.6) out.push({ score: (avgAtc - rate(p.atc, p.views)) * p.views, text: `"${p.title}" is viewed a lot (${fmt(p.views, "int")}) but only ${fmt(rate(p.atc, p.views), "pct")} add it to cart vs ${fmt(avgAtc, "pct")} average. Check price, photos and stock.` });
  for (const s of d.search) if (s.searches >= 10 && s.zero / s.searches > 0.5) out.push({ score: s.searches, text: `Search "${s.q}" returns nothing ${fmt(s.zero / s.searches, "pct")} of the time (${s.searches} searches). Add a redirect or synonyms.` });
  for (const x of d.fric) if (x.sessions >= 10 && rate(x.purchases, x.sessions) < cvr * 0.7) out.push({ score: x.sessions * (cvr - rate(x.purchases, x.sessions)) * 10, text: `${x.type === "js_error" ? "JS error" : x.type === "rage_click" ? "Rage clicks" : "Dead clicks"} on ${x.path} (${x.what}) hit ${x.sessions} sessions, which then converted at ${fmt(rate(x.purchases, x.sessions), "pct")}.` });
  return out.sort((a, b) => b.score - a.score).slice(0, 6).map((x) => x.text);
}
