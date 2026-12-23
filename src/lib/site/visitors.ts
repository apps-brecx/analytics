// The Visitors page: the same breakdowns and click-to-filter as Live now, for any date range.
// Live now filters a small snapshot in the browser; a date range can hold tens of thousands of visits,
// so here every filter is applied in the database. Filters come from the address, so a filtered view is a link.
//
// How a filter works: the place filters (came from, landing page, country, device) and "who" pick visits;
// the step filter then keeps the people whose furthest step across those visits got that far. Every count is
// people (different browsers), so a tile, the list below it and the count on the list always agree.
// Each breakdown leaves out its own filter (like Live now), so the other rows stay visible to switch to.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { likelyName } from "../signal-match";
import { cached, timedSql } from "../timed";
import { STORE_TZ, utcBounds, type Range } from "../tz";
import { HUMAN, deviceOf, deviceSql, n, type Device } from "./common";
import { pageName } from "./live";
import { visitSearches } from "./visit-search";
import { searchShort } from "./search-match";
import { visitCampaigns, type VisitCampaign } from "./visit-campaign";

export type Who = "all" | "new" | "returning" | "customers";
export type Step = "all" | "product" | "cart" | "checkout" | "bought" | "left" | "rage";
export type VisitorFilters = { dev: Device; src: string | null; pg: string | null; cc: string | null; who: Who; st: Step };
type Key = "dev" | "src" | "pg" | "cc" | "who" | "st";

const WHO: Who[] = ["all", "new", "returning", "customers"];
const STEPS: Step[] = ["all", "product", "cart", "checkout", "bought", "left", "rage"];
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const clip = (v: string | null, max: number) => (v && v.length <= max ? v : null);

export function visitorFilters(sp: SP): VisitorFilters {
  const who = one(sp.who) as Who | null, st = one(sp.st) as Step | null;
  return {
    dev: deviceOf(one(sp.dev)),
    src: clip(one(sp.src), 60),
    pg: clip(one(sp.pg), 500),
    cc: clip(one(sp.cc), 8),
    who: who && WHO.includes(who) ? who : "all",
    st: st && STEPS.includes(st) ? st : "all",
  };
}
/** The filters as address parameters (null = not set), for links that keep them. */
export function filterParams(vf: VisitorFilters): Record<string, string | null> {
  return { dev: vf.dev === "all" ? null : vf.dev, src: vf.src, pg: vf.pg, cc: vf.cc, who: vf.who === "all" ? null : vf.who, st: vf.st === "all" ? null : vf.st };
}

const LANDING = Prisma.sql`split_part(COALESCE(s."landingPage", '/'), '?', 1)`;
const STEP_HAVING: Record<Exclude<Step, "all">, Prisma.Sql> = {
  product: Prisma.sql`MAX(f."maxStep") >= 3`,
  cart: Prisma.sql`MAX(f."maxStep") >= 4`,
  checkout: Prisma.sql`MAX(f."maxStep") >= 6`,
  bought: Prisma.sql`MAX(f."maxStep") >= 10`,
  left: Prisma.sql`MAX(f."maxStep") >= 4 AND MAX(f."maxStep") < 10`,
  rage: Prisma.sql`SUM(f."rageClicks") > 0`,
};

/**
 * People who placed an order in these dates, in the sales channels picked at the top (the same orders Home counts,
 * $0 replacement orders and test orders left out). Our checkout tracking misses some purchases (express checkouts,
 * Shop Pay), but the order itself carries the shopper's browser id from the cart, so this catches them.
 */
function buyers(range: Range, channels: string[]) {
  const b = utcBounds(range);
  return Prisma.sql`SELECT DISTINCT o."visitorId" FROM "Order" o WHERE o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND NOT o.test
    AND o."totalSales" > 0 AND o."visitorId" IS NOT NULL AND o."channelKey" IN (${channels.length ? Prisma.join(channels) : Prisma.sql`NULL`})`;
}

/** `WITH f AS (matching visits), g AS (f, only people at the picked step)`; read from g. */
function scope(range: Range, vf: VisitorFilters, channels: string[], skip?: Key): Prisma.Sql {
  const b = utcBounds(range);
  const w: Prisma.Sql[] = [Prisma.sql`s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt}`, HUMAN];
  if (skip !== "dev" && vf.dev !== "all") w.push(Prisma.sql`TRUE ${deviceSql(vf.dev)}`);
  if (skip !== "src" && vf.src) w.push(Prisma.sql`s.channel = ${vf.src}`);
  if (skip !== "pg" && vf.pg) w.push(Prisma.sql`${LANDING} = ${vf.pg}`);
  if (skip !== "cc" && vf.cc) w.push(vf.cc === "??" ? Prisma.sql`s.country IS NULL` : Prisma.sql`s.country = ${vf.cc}`);
  if (skip !== "who" && vf.who === "new") w.push(Prisma.sql`v."firstSeen" >= ${b.gte}`);
  if (skip !== "who" && vf.who === "returning") w.push(Prisma.sql`v."firstSeen" < ${b.gte}`);
  if (skip !== "who" && vf.who === "customers") w.push(Prisma.sql`EXISTS (SELECT 1 FROM "Person" p JOIN "Customer" c ON c.id = p."customerId" WHERE p.id = v."personId" AND c."firstOrderAt" < ${b.gte})`);
  const step = skip !== "st" && vf.st !== "all" ? STEP_HAVING[vf.st] : null;
  return Prisma.sql`WITH buyers AS (${buyers(range, channels)}), f AS (
      SELECT s.id, s."visitorId", s."startedAt", s."endedAt", s."maxStep" AS "rawStep",
             CASE WHEN s."visitorId" IN (SELECT "visitorId" FROM buyers) THEN 10 ELSE s."maxStep" END AS "maxStep", s."rageClicks", s.channel, s.country, s.device, s.browser, s.os,
             s.pageviews, s."engagedMs", s."orderId", s.revenue, ${LANDING} AS landing, v."firstSeen", v."personId"
        FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId"
       WHERE ${Prisma.join(w, " AND ")}
    ), g AS (
      SELECT * FROM f ${step ? Prisma.sql`WHERE f."visitorId" IN (SELECT f."visitorId" FROM f GROUP BY 1 HAVING ${step})` : Prisma.empty}
    )`;
}

/**
 * People per row of a breakdown, leaving out that breakdown's own filter. With a step filter on, each row counts the
 * people who reached the step in that row's own visits, so the number on a row is exactly what the list shows after clicking it.
 */
function split(range: Range, vf: VisitorFilters, channels: string[], skip: "src" | "pg" | "cc" | "dev", key: Prisma.Sql, tail: Prisma.Sql) {
  const step = vf.st !== "all" ? STEP_HAVING[vf.st] : Prisma.sql`TRUE`;
  return timedSql`${scope(range, { ...vf, st: "all" }, channels, skip)}
    SELECT k, COUNT(*)::int n FROM (SELECT ${key} k, f."visitorId" FROM f GROUP BY 1, 2 HAVING ${step}) q GROUP BY 1 ${tail}`;
}

export type Row = { key: string; n: number };
export type Board = {
  people: number; visits: number; fresh: number; known: number;
  product: number; cart: number; checkout: number; bought: number; left: number; rage: number; customers: number;
  sources: Row[]; landings: Row[]; countries: Row[]; phones: number; computers: number; byHour: number[];
  /** Readable names for the landing pages shown (product titles where we have them). */
  pageNames: Record<string, string>;
};

/** Readable names for store paths, with the product's own title for product pages. */
async function pageNames(paths: string[]): Promise<Record<string, string>> {
  const handles = new Set<string>();
  for (const p of paths) { const m = /\/products\/([^/?]+)/.exec(p); if (m) handles.add(m[1]); }
  const prods = handles.size ? await prisma.product.findMany({ where: { handle: { in: [...handles] } }, select: { handle: true, title: true } }) : [];
  const titles = new Map(prods.map((p) => [p.handle ?? "", p.title]));
  const out: Record<string, string> = {};
  for (const p of paths) { try { out[p] = pageName(p, titles); } catch { out[p] = p; } }
  return out;
}

async function boardNow(range: Range, vf: VisitorFilters, channels: string[]): Promise<Board> {
  const b = utcBounds(range);
  const kv = (rows: Record<string, unknown>[]) => rows.map((r) => ({ key: String(r.k ?? ""), n: n(r.n) }));
  const [[t], sources, landings, countries, devices, hours] = await Promise.all([
    // The step tiles show every step, so they leave out the step filter.
    timedSql`${scope(range, vf, channels, "st")}
      SELECT COUNT(DISTINCT "visitorId")::int people, COUNT(*)::int visits,
             COUNT(DISTINCT "visitorId") FILTER (WHERE "firstSeen" >= ${b.gte})::int fresh,
             COUNT(DISTINCT "visitorId") FILTER (WHERE "maxStep" >= 3)::int product, COUNT(DISTINCT "visitorId") FILTER (WHERE "maxStep" >= 4)::int cart,
             COUNT(DISTINCT "visitorId") FILTER (WHERE "maxStep" >= 6)::int checkout, COUNT(DISTINCT "visitorId") FILTER (WHERE "maxStep" >= 10)::int bought,
             COUNT(DISTINCT "visitorId") FILTER (WHERE "rageClicks" > 0)::int rage,
             COUNT(DISTINCT "visitorId") FILTER (WHERE EXISTS (SELECT 1 FROM "Person" p WHERE p.id = g."personId" AND p."emailHash" IS NOT NULL))::int known,
             COUNT(DISTINCT "visitorId") FILTER (WHERE EXISTS (SELECT 1 FROM "Person" p JOIN "Customer" c ON c.id = p."customerId" WHERE p.id = g."personId" AND c."firstOrderAt" < ${b.gte}))::int customers,
             (SELECT COUNT(*) FROM (SELECT 1 FROM g g2 GROUP BY g2."visitorId" HAVING MAX(g2."maxStep") >= 4 AND MAX(g2."maxStep") < 10) q)::int "left"
        FROM g`,
    split(range, vf, channels, "src", Prisma.sql`f.channel`, Prisma.sql`ORDER BY 2 DESC, 1 LIMIT 12`),
    split(range, vf, channels, "pg", Prisma.sql`f.landing`, Prisma.sql`ORDER BY 2 DESC, 1 LIMIT 12`),
    split(range, vf, channels, "cc", Prisma.sql`COALESCE(f.country, '??')`, Prisma.sql`ORDER BY 2 DESC, 1 LIMIT 12`),
    split(range, vf, channels, "dev", Prisma.sql`CASE WHEN f.device IN ('mobile','tablet') THEN 'mobile' WHEN f.device = 'desktop' THEN 'desktop' ELSE 'other' END`, Prisma.empty),
    timedSql`${scope(range, vf, channels)} SELECT EXTRACT(HOUR FROM ("startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})::int h, COUNT(*)::int n FROM g GROUP BY 1`,
  ]);
  const byHour = Array<number>(24).fill(0);
  for (const r of hours) byHour[n(r.h)] = n(r.n);
  return {
    people: n(t.people), visits: n(t.visits), fresh: n(t.fresh), known: n(t.known),
    product: n(t.product), cart: n(t.cart), checkout: n(t.checkout), bought: n(t.bought), left: n(t.left), rage: n(t.rage), customers: n(t.customers),
    sources: kv(sources), landings: kv(landings), countries: kv(countries), phones: n(devices.find((r) => r.k === "mobile")?.n), computers: n(devices.find((r) => r.k === "desktop")?.n), byHour,
    pageNames: await pageNames([...kv(landings).map((r) => r.key), ...(vf.pg ? [vf.pg] : [])]),
  };
}

export type Person = {
  id: string; name: string | null; isNew: boolean; known: boolean; customerId: string | null; customerOrders: number;
  firstSeen: string; lastSeen: string; visits: number; pages: number; engagedMs: number; step: number; steps: number[];
  rage: number; orders: number; revenue: number; lastOrderId: string | null;
  country: string | null; device: string | null; browser: string | null; os: string | null; channel: string; landing: string;
  recorded: number; lastSessionId: string; lastRecordedId: string | null;
  /** What they searched on Google before their latest visit, when known. */
  search: string | null;
  /** Paid latest visit: its campaign and ad group by name, with links. */
  ad: VisitCampaign | null;
};

async function peopleNow(range: Range, vf: VisitorFilters, channels: string[], limit: number, offset: number): Promise<{ total: number; people: Person[]; pageNames: Record<string, string> }> {
  const b = utcBounds(range);
  const sc = scope(range, vf, channels);
  const [rows, [c]] = await Promise.all([
    timedSql`${sc}, pp AS (
        SELECT g."visitorId" id, MIN(g."firstSeen") "firstSeen", MAX(g."endedAt") "lastSeen", MAX(g."personId") "personId",
               COUNT(*)::int visits, SUM(g.pageviews)::int pages, SUM(g."engagedMs")::float engaged, MAX(g."maxStep")::int step,
               SUM(g."rageClicks")::int rage,
               (array_agg(g.country ORDER BY g."startedAt" DESC))[1] country, (array_agg(g.device ORDER BY g."startedAt" DESC))[1] device,
               (array_agg(g.browser ORDER BY g."startedAt" DESC))[1] browser, (array_agg(g.os ORDER BY g."startedAt" DESC))[1] os,
               (array_agg(g.channel ORDER BY g."startedAt" DESC))[1] channel, (array_agg(g.landing ORDER BY g."startedAt" DESC))[1] landing,
               array_agg(g.id ORDER BY g."startedAt" DESC) ids,
               array_agg(g."rawStep" ORDER BY g."startedAt") steps
          FROM g GROUP BY g."visitorId" ORDER BY MAX(g."endedAt") DESC LIMIT ${limit} OFFSET ${offset}
      )
      SELECT pp.*, EXISTS (SELECT 1 FROM "Visitor" m WHERE m.id = pp.id AND m."matchState" = 'likely') likely, p."emailHash" IS NOT NULL known, ord.n orders, ord.v revenue, ord.last "lastOrderId", c.id "customerId", c."firstName", c."lastName", c."ordersCount",
             (SELECT COUNT(*) FROM "Replay" r WHERE r."sessionId" = ANY (pp.ids))::int recorded,
             (SELECT x.id FROM unnest(pp.ids) WITH ORDINALITY x(id, i) WHERE EXISTS (SELECT 1 FROM "Replay" r WHERE r."sessionId" = x.id) ORDER BY x.i LIMIT 1) "lastRecordedId"
        FROM pp LEFT JOIN "Person" p ON p.id = pp."personId" LEFT JOIN "Customer" c ON c.id = p."customerId"
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::int n, COALESCE(SUM(o."totalSales"), 0)::float v, (array_agg(o.id ORDER BY o."processedAt" DESC))[1] last
            FROM "Order" o WHERE o."visitorId" = pp.id AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND NOT o.test AND o."totalSales" > 0
             AND o."channelKey" IN (${channels.length ? Prisma.join(channels) : Prisma.sql`NULL`})
        ) ord ON TRUE
       ORDER BY pp."lastSeen" DESC`,
    timedSql`${sc} SELECT COUNT(DISTINCT "visitorId")::int n FROM g`,
  ]);
  const lastIds = rows.map((r) => String((r.ids as string[])[0]));
  const [googleSearch, camps] = await Promise.all([visitSearches(lastIds), visitCampaigns(lastIds)]);
  const short = (f: unknown, l: unknown) => { const a = String(f ?? "").trim(), z = String(l ?? "").trim(); return a ? `${a}${z ? ` ${z[0].toUpperCase()}.` : ""}` : null; };
  return {
    total: n(c.n),
    pageNames: await pageNames(rows.map((r) => String(r.landing ?? "/"))),
    people: rows.map((r) => ({
      id: String(r.id), name: r.customerId ? likelyName(short(r.firstName, r.lastName), r.likely) : null, isNew: (r.firstSeen as Date) >= b.gte, known: Boolean(r.known),
      customerId: (r.customerId as string) ?? null, customerOrders: n(r.ordersCount),
      firstSeen: (r.firstSeen as Date).toISOString(), lastSeen: (r.lastSeen as Date).toISOString(),
      visits: n(r.visits), pages: n(r.pages), engagedMs: n(r.engaged), step: n(r.step), steps: boughtSquare(((r.steps as number[]) ?? []).map(Number), n(r.orders)),
      rage: n(r.rage), orders: n(r.orders), revenue: n(r.revenue), lastOrderId: (r.lastOrderId as string) ?? null,
      country: (r.country as string) ?? null, device: (r.device as string) ?? null, browser: (r.browser as string) ?? null, os: (r.os as string) ?? null,
      channel: String(r.channel ?? ""), landing: String(r.landing ?? "/"), recorded: n(r.recorded), lastSessionId: String((r.ids as string[])[0]), lastRecordedId: (r.lastRecordedId as string) ?? null,
      search: searchShort(googleSearch.get(String((r.ids as string[])[0]))),
      ad: camps.get(String((r.ids as string[])[0])) ?? null,
    })),
  };
}

/** One square per visit. When our checkout tracking missed the purchase, show their latest visit as the one that bought. */
function boughtSquare(steps: number[], orders: number) {
  if (!orders || !steps.length || steps.some((x) => x >= 10)) return steps;
  return [...steps.slice(0, -1), 10];
}

// A filter click re-reads the page; identical reads within a minute (paging back, two tabs) come from memory.
const key = (range: Range, vf: VisitorFilters, ch: string[]) => `${range.from}:${range.to}:${JSON.stringify(vf)}:${[...ch].sort().join(",")}`;
export const visitorBoard = (range: Range, vf: VisitorFilters, channels: string[]) =>
  cached(`site:vboard:${key(range, vf, channels)}`, 60_000, () => boardNow(range, vf, channels));
export const visitorPeople = (range: Range, vf: VisitorFilters, channels: string[], limit = 50, offset = 0) =>
  cached(`site:vpeople:${key(range, vf, channels)}:${limit}:${offset}`, 30_000, () => peopleNow(range, vf, channels, limit, offset));
