// Pages: every kind of page on the store, with what visitors do on it.
//
// A "page" here is a page type: every product page is one page (they share one layout, only the bottle differs),
// every collection page is one page, and so on. Each page type can be opened to see one of its pages alone.
//
// Where the numbers come from (our own tracking, real people only, same rule as every other page):
// - The pages of a visit, in order: page_view events on the store plus Shopify's checkout pages (ck_page, from
//   the checkout pixel; repeated loads of one checkout page count once). This order gives where people came
//   from, where they went next, and where they left the site.
// - Added to cart on this page: an add_to_cart event sent while the shopper was on the page (a cart drawer add on a
//   collection page counts for the collection page).
// - Time on page: the time the page was open in front of them and in use (engagedMs, sent when the page is left or
//   hidden). Scroll: the deepest point they reached, as a share of the page's height.
// - Bought: the visit placed an order (the order is tied to the visit even when the checkout pixel missed it).
// Visits that only exist on Shopify's checkout (session ids starting "ck") are left out: we never saw their store pages.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { cached, timedSql } from "../timed";
import { utcBounds, type Range } from "../tz";
import { HUMAN, dayOf, deviceSql, elementLabel, n, type Device } from "./common";
import { safeDecode } from "../clean";

// ------------------------------------------------------------------ page types

export type PageType = { key: string; label: string; one: string; what: string };
const TYPES: PageType[] = [
  { key: "home", label: "Home page", one: "Home page", what: "syruvia.com itself." },
  { key: "product", label: "Product pages", one: "Product page", what: "Every product's own page (/products/...). One layout, a different bottle on each." },
  { key: "collection", label: "Collection pages", one: "Collection page", what: "Lists of products (/collections/...), like Sugar free or Holiday specials." },
  { key: "search", label: "Search results", one: "Search results", what: "The store's own search results page." },
  { key: "cart", label: "Cart page", one: "Cart page", what: "The full cart page (/cart). A cart that slides out on another page counts for that page." },
  { key: "checkout", label: "Checkout", one: "Checkout", what: "Shopify's checkout, from the checkout pixel (contact, shipping and payment)." },
  { key: "thanks", label: "Order confirmation", one: "Order confirmation", what: "Shopify's thank-you page after paying." },
  { key: "account", label: "Account and sign in", one: "Account page", what: "Sign in, create account, order history." },
  { key: "article", label: "Blog posts", one: "Blog post", what: "Single blog and recipe posts." },
  { key: "blog", label: "Blog lists", one: "Blog list", what: "The lists of blog and recipe posts." },
  { key: "policies", label: "Policies", one: "Policy page", what: "Shipping, refund and privacy policies." },
  { key: "other", label: "Other pages", one: "Other page", what: "Anything that doesn't fit the types above." },
];
const TYPE_MAP = new Map(TYPES.map((t) => [t.key, t]));
const nice = (h: string) => { const s = h.replace(/[-_]+/g, " ").trim(); return s ? s[0].toUpperCase() + s.slice(1) : h; };

/** Shopify template names in a key: "brand-page", "variety-pack"... */
const TPL = /^[a-z0-9][a-z0-9-]{0,60}$/;

/**
 * The page type for a key: fixed types; "product.<template>" / "collection.<template>" for product and collection
 * pages that use one of the store's own Shopify templates ("product" alone = the default template); or
 * "p-<handle>" for each of the store's own pages (/pages/<handle>).
 */
export function pageType(key: string): PageType | null {
  const t = TYPE_MAP.get(key);
  if (t) return t;
  const tm = /^(product|collection)\.(.+)$/.exec(key);
  if (tm && TPL.test(tm[2])) {
    const name = nice(tm[2]), kind = tm[1] === "product" ? "product" : "collection";
    return { key, label: `${name} ${kind} pages`, one: `${name} ${kind} page`, what: `${kind === "product" ? "Product" : "Collection"} pages that use the “${tm[2]}” template in Shopify. They share one layout; only the ${kind === "product" ? "product shown changes" : "products listed change"}.` };
  }
  const m = /^p-([a-z0-9][a-z0-9-]{0,120})$/.exec(key);
  if (m) { const name = nice(m[1]); return { key, label: name, one: name, what: `The store page /pages/${m[1]}.` }; }
  return null;
}
/** Which Shopify template each product and collection uses ("product|handle" -> template), from StoreTemplate. */
export type Templates = Map<string, string>;
export function storeTemplates(): Promise<Templates> {
  return cached("pages:templates", 600_000, async () => new Map((await prisma.storeTemplate.findMany({ where: { template: { not: null } } }))
    .filter((r) => TPL.test((r.template ?? "").toLowerCase())).map((r) => [`${r.kind}|${r.handle}`, r.template!.toLowerCase()])));
}
/** Default-template product/collection pages get a plainer name once the store has other templates. */
export function withDefaultNames(t: PageType, tpl: Templates): PageType {
  const kinds = new Set([...tpl.keys()].map((k) => k.split("|")[0]));
  if (t.key === "product" && kinds.has("product")) return { ...t, label: "Product pages (default template)", one: "Product page (default template)", what: "Product pages that use Shopify's default product template." };
  if (t.key === "collection" && kinds.has("collection")) return { ...t, label: "Collection pages (default template)", one: "Collection page (default template)", what: "Collection pages that use Shopify's default collection template." };
  return t;
}
/** Page type of a store path (already cleaned by normPath). Kept in step with GROUP_OF below; tests check both agree. */
export function typeOfPath(np: string, tpl: Templates = new Map()): string {
  if (np === "/") return "home";
  const pm = /^\/products\/([^/]+)/.exec(np);
  if (pm) { const t = tpl.get(`product|${pm[1]}`); return t ? `product.${t}` : "product"; }
  const cm = /^\/collections(?:\/([^/]+))?/.exec(np);
  if (cm && /^\/collections(\/|$)/.test(np)) { const t = cm[1] ? tpl.get(`collection|${cm[1]}`) : undefined; return t ? `collection.${t}` : "collection"; }
  if (/^\/cart/.test(np)) return "cart";
  if (np === "/checkout") return "checkout";
  if (np === "/checkout/done") return "thanks";
  if (/^\/search/.test(np)) return "search";
  if (/^\/blogs\/[^/]+\/[^/]+/.test(np)) return "article";
  if (/^\/blogs\//.test(np)) return "blog";
  if (/^\/account/.test(np)) return "account";
  if (/^\/pages\/[^/]+/.test(np)) return `p-${np.split("/")[2].replace(/[^a-z0-9-]/g, "")}`;
  if (/^\/policies\//.test(np)) return "policies";
  return "other";
}
/** True when a path belongs to a page type (for a key that may carry a template). */
export const pathInType = (np: string, key: string, tpl: Templates) => typeOfPath(np, tpl) === key;
/** The same cleaning the database does: no query string, no trailing slash, lower case, and a product opened from a
 *  collection (/collections/x/products/y) is that product's page. */
export function normPath(path: string): string {
  let p = (path.split("?")[0] || "/").toLowerCase().replace(/^\/collections\/[^/]+\/products\//, "/products/");
  if (p.length > 1) p = p.replace(/\/+$/, "") || "/";
  return p;
}

export const NP = (col: Prisma.Sql) => Prisma.sql`lower(regexp_replace(regexp_replace(split_part(COALESCE(${col}, '/'), '?', 1), '^/collections/[^/]+/products/', '/products/', 'i'), '(.)/+$', ${"\\1"}))`;
/** A pixel event's page, cleaned. Checkout loads are "/checkout", and its thank-you page "/checkout/done". */
const EV_NP = Prisma.sql`CASE WHEN e.type LIKE 'ck\\_%' OR e.path LIKE '/checkouts/%' THEN CASE WHEN e.path ~ '/(thank-you|thank_you|processing)' THEN '/checkout/done' ELSE '/checkout' END ELSE ${NP(Prisma.sql`e.path`)} END`;
export const GROUP_OF = (np: Prisma.Sql) => Prisma.sql`CASE
  WHEN ${np} = '/' THEN 'home'
  WHEN ${np} ~ '^/products/[^/]+' THEN 'product' || COALESCE('.' || (SELECT lower(st.template) FROM "StoreTemplate" st WHERE st.kind = 'product' AND st.handle = split_part(${np}, '/', 3) AND lower(st.template) ~ '^[a-z0-9][a-z0-9-]{0,60}$'), '')
  WHEN ${np} ~ '^/collections(/|$)' THEN 'collection' || COALESCE('.' || (SELECT lower(st.template) FROM "StoreTemplate" st WHERE st.kind = 'collection' AND st.handle = split_part(${np}, '/', 3) AND lower(st.template) ~ '^[a-z0-9][a-z0-9-]{0,60}$'), '')
  WHEN ${np} ~ '^/cart' THEN 'cart'
  WHEN ${np} = '/checkout' THEN 'checkout'
  WHEN ${np} = '/checkout/done' THEN 'thanks'
  WHEN ${np} ~ '^/search' THEN 'search'
  WHEN ${np} ~ '^/blogs/[^/]+/[^/]+' THEN 'article'
  WHEN ${np} ~ '^/blogs/' THEN 'blog'
  WHEN ${np} ~ '^/account' THEN 'account'
  WHEN ${np} ~ '^/pages/[^/]+' THEN 'p-' || regexp_replace(split_part(${np}, '/', 3), '[^a-z0-9-]', '', 'g')
  WHEN ${np} ~ '^/policies/' THEN 'policies'
  ELSE 'other' END`;
/** A number from an event's props, or null when it isn't one (a broken or hostile event can't break the page). */
const NUM = (k: string) => Prisma.sql`CASE WHEN (e.props->>${k}) ~ '^[0-9]{1,9}(\\.[0-9]+)?$' THEN (e.props->>${k})::float END`;

/** Every page shown in the visit order, plus per page in a visit: time on it, how far down, added to cart.
 *  Each time, scroll and add-to-cart event belongs to the page that was open when it happened (from that page's view
 *  to the next one), not to the address on the event: some pages (the bundle builder) change their address without
 *  loading a new page, so their add to cart carries another product's address. */
export function visitPages(range: Range, device: Device): Prisma.Sql {
  const b = utcBounds(range);
  const inScope = Prisma.sql`e.ts >= ${b.gte} AND e.ts < ${b.lt} AND ${HUMAN} ${deviceSql(device)} AND s.id NOT LIKE 'ck%'`;
  return Prisma.sql`
    seq0 AS (
      SELECT e."sessionId" sid, s."visitorId" vid, e.ts, e.id, e.type, ${EV_NP} np,
             CASE WHEN s.device IN ('mobile', 'tablet') THEN 'mobile' WHEN s.device = 'desktop' THEN 'desktop' ELSE 'other' END devc,
             s.channel ch, (s."orderId" IS NOT NULL OR s."maxStep" >= 10) bought, COALESCE(s.revenue, 0)::float rev
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type IN ('page_view', 'ck_page') AND ${inScope}
    ), seq1 AS (
      SELECT seq0.*, lag(np) OVER (PARTITION BY sid ORDER BY ts, id) p0 FROM seq0
    ), grps AS (
      SELECT np, ${GROUP_OF(Prisma.sql`np`)} grp FROM (SELECT DISTINCT np FROM seq1) x
    ), seq AS (
      SELECT sid, vid, ts, seq1.np, grps.grp, devc, ch, bought, rev,
             row_number() OVER w rn, lag(seq1.np) OVER w prv, lead(seq1.np) OVER w nxt, lead(ts) OVER w nts, COUNT(*) OVER (PARTITION BY sid) cnt,
             MAX(ts) FILTER (WHERE seq1.np = '/checkout') OVER (PARTITION BY sid) "lastCk"
        FROM seq1 JOIN grps ON grps.np = seq1.np WHERE NOT (type = 'ck_page' AND p0 IS NOT DISTINCT FROM seq1.np)
      WINDOW w AS (PARTITION BY sid ORDER BY ts, id)
    ), ev AS (
      SELECT e."sessionId" sid, e.ts,
             CASE WHEN e.type = 'page_hidden' THEN ${NUM("engagedMs")} END ms,
             CASE WHEN e.type = 'page_hidden' THEN ${NUM("scroll")} WHEN e.type = 'scroll' THEN ${NUM("depth")} END sc,
             e.type = 'add_to_cart' atc, e.type = 'click' clk, e.type = 'rage_click' rage, e.type = 'dead_click' dead
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type IN ('page_hidden', 'scroll', 'add_to_cart', 'click', 'rage_click', 'dead_click') AND ${inScope}
    ), eng AS (
      SELECT seq.sid, seq.rn, SUM(ev.ms) ms, MAX(ev.sc) sc, bool_or(ev.atc) atc, bool_or(ev.clk) clk, bool_or(ev.rage) rage, bool_or(ev.dead) dead
        FROM seq JOIN ev ON ev.sid = seq.sid AND ev.ts >= seq.ts AND (seq.nts IS NULL OR ev.ts < seq.nts)
       GROUP BY 1, 2
    ), pe AS (
      SELECT sid, vid, np, grp, devc, ch, bought, rev, MIN(ts) ts, COUNT(*)::int views,
             bool_or(rn = 1) entered, bool_or(nxt IS NULL) exited, bool_or(rn = 1 AND cnt = 1) bounced,
             CASE WHEN SUM(eng.ms) IS NOT NULL AND grp NOT IN ('checkout', 'thanks') THEN LEAST(SUM(eng.ms), 1800000) END ms,
             CASE WHEN MAX(eng.sc) IS NOT NULL AND grp NOT IN ('checkout', 'thanks') THEN LEAST(MAX(eng.sc), 100) END sc, COALESCE(bool_or(eng.atc), false) atc,
             COALESCE(bool_or(eng.clk), false) clk, COALESCE(bool_or(eng.rage), false) rage, COALESCE(bool_or(eng.dead), false) dead, COALESCE(bool_or(seq."lastCk" > seq.ts), false) "ckAfter"
        FROM seq LEFT JOIN eng USING (sid, rn)
       GROUP BY sid, vid, np, grp, devc, ch, bought, rev
    )`;
}

/** The numbers for one row (a page type, one page, a device, a day...). */
export const STATS = Prisma.sql`
  COUNT(DISTINCT sid)::int visits, COUNT(DISTINCT vid)::int people, SUM(views)::int views,
  COUNT(DISTINCT sid) FILTER (WHERE entered)::int entered, COUNT(DISTINCT sid) FILTER (WHERE bounced)::int bounced,
  COUNT(DISTINCT sid) FILTER (WHERE exited)::int exited, COUNT(DISTINCT sid) FILTER (WHERE exited AND NOT bought)::int "leftNoBuy",
  COUNT(DISTINCT sid) FILTER (WHERE atc)::int atc, COUNT(DISTINCT sid) FILTER (WHERE bought)::int bought,
  COUNT(ms)::int "msN", percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) "msMed", AVG(ms)::float "msAvg",
  COUNT(sc)::int "scN", AVG(sc)::float "scAvg", COUNT(*) FILTER (WHERE sc >= 50)::int sc50, COUNT(*) FILTER (WHERE sc >= 75)::int sc75, COUNT(*) FILTER (WHERE sc >= 90)::int sc90,
  COUNT(DISTINCT sid) FILTER (WHERE ms >= 10000)::int stayed, COUNT(DISTINCT sid) FILTER (WHERE sc >= 50)::int half,
  COUNT(DISTINCT sid) FILTER (WHERE clk)::int clicked, COUNT(DISTINCT sid) FILTER (WHERE rage)::int rage, COUNT(DISTINCT sid) FILTER (WHERE dead)::int dead, COUNT(DISTINCT sid) FILTER (WHERE "ckAfter" OR bought)::int "toCheckout"`;

export type PageStats = {
  visits: number; people: number; views: number; entered: number; bounced: number; exited: number; leftNoBuy: number; atc: number; bought: number;
  /** Visits (page in a visit) with a time reading, and the typical (median) and average time, ms. */
  msN: number; msMed: number | null; msAvg: number | null;
  /** Page-in-visit rows with a scroll reading, their average scroll % and how many reached half / three quarters / the bottom. */
  scN: number; scAvg: number | null; sc50: number; sc75: number; sc90: number;
  /** Visits that: had the page open 10s+, scrolled past half of it, clicked something on it, went to checkout after it (or bought). */
  stayed: number; half: number; clicked: number; toCheckout: number;
  /** Visits with a rage click or a dead click on it. */
  rage: number; dead: number;
};
const toStats = (r: Record<string, unknown>): PageStats => ({
  visits: n(r.visits), people: n(r.people), views: n(r.views), entered: n(r.entered), bounced: n(r.bounced), exited: n(r.exited), leftNoBuy: n(r.leftNoBuy),
  atc: n(r.atc), bought: n(r.bought), msN: n(r.msN), msMed: r.msMed == null ? null : Number(r.msMed), msAvg: r.msAvg == null ? null : Number(r.msAvg),
  scN: n(r.scN), scAvg: r.scAvg == null ? null : Number(r.scAvg), sc50: n(r.sc50), sc75: n(r.sc75), sc90: n(r.sc90),
  stayed: n(r.stayed), half: n(r.half), clicked: n(r.clicked), toCheckout: n(r.toCheckout), rage: n(r.rage), dead: n(r.dead),
});

/** Visits that saw the site at all in these dates, and how many of them left without buying: the whole for "share of all exits". */
export type SiteTotals = { visits: number; leftNoBuy: number; people: number };

export type PageRow = PageStats & { key: string; label: string; pages: number; topPath: string | null };
export type PagesList = { site: SiteTotals; types: PageRow[]; paths: PageRow[] };

async function listNow(range: Range, device: Device): Promise<PagesList> {
  const tpl = await storeTemplates();
  const rows = await timedSql`WITH ${visitPages(range, device)}
    SELECT GROUPING(grp)::int gg, GROUPING(np)::int gn, grp, np, ${STATS}, COUNT(DISTINCT np)::int pages,
           (array_agg(np ORDER BY views DESC))[1] "topPath",
           COUNT(DISTINCT sid) FILTER (WHERE NOT bought)::int nobuy
      FROM pe GROUP BY GROUPING SETS ((), (grp), (grp, np))`;
  const site = rows.find((r) => n(r.gg) === 1 && n(r.gn) === 1);
  const types: PageRow[] = [], paths: PageRow[] = [];
  const pathRows = rows.filter((r) => n(r.gg) === 0 && n(r.gn) === 0).sort((a, b) => n(b.visits) - n(a.visits)).slice(0, 400);
  const titles = await productTitles(pathRows.map((r) => String(r.np)));
  for (const r of rows) {
    if (n(r.gg) === 0 && n(r.gn) === 1) {
      const t0 = pageType(String(r.grp)), t = t0 && withDefaultNames(t0, tpl);
      if (t) types.push({ ...toStats(r), key: t.key, label: t.label, pages: n(r.pages), topPath: r.topPath ? String(r.topPath) : null });
    }
  }
  for (const r of pathRows) paths.push({ ...toStats(r), key: String(r.grp), label: labelOfPath(String(r.np), titles), pages: 1, topPath: String(r.np) });
  types.sort((a, b) => b.visits - a.visits);
  return { site: { visits: n(site?.visits), leftNoBuy: n(site?.nobuy), people: n(site?.people) }, types, paths };
}
export function pagesList(range: Range, device: Device) {
  return cached(`pages:list:${range.from}:${range.to}:${device}`, 120_000, () => listNow(range, device));
}

// ------------------------------------------------------------------ one page type (or one page)

export type Flow = { key: string; label: string; /** The page type and page to open for this row (null = nothing to open). */ to: { type: string; path: string | null } | null; visits: number; kind: "type" | "page" | "left" | "entered" };
export type ClickRow = { label: string; el: string; text: string; clicks: number; visits: number; kind: "click" | "rage_click" | "dead_click" };
export type PageDetail = {
  type: PageType; path: string | null; pathLabel: string | null;
  stats: PageStats; site: SiteTotals;
  /** The pages of this type, most visited first (only when looking at the whole type). */
  pages: PageRow[];
  devices: (PageStats & { key: string })[];
  sources: (PageStats & { key: string })[];
  days: (PageStats & { key: string })[];
  time: { key: string; label: string; n: number }[];
  /** Share of measured visits that got at least 0%, 10% ... 100% of the way down (11 steps), overall and per device. */
  scroll: Record<"all" | "mobile" | "desktop", { total: number; reached: number[] }>;
  cameFrom: Flow[]; wentTo: Flow[]; nextPages: Flow[];
  clicks: ClickRow[]; problems: ClickRow[]; clickedViews: number; errors: number;
  searches: { q: string; n: number; zero: number }[];
  speed: { devc: string; lcp: number | null; inp: number | null; n: number }[];
};

const TIME_BUCKETS: [string, string, number][] = [["t0", "Under 5s", 5_000], ["t1", "5–15s", 15_000], ["t2", "15–30s", 30_000], ["t3", "30s–1m", 60_000], ["t4", "1–2m", 120_000], ["t5", "2–5m", 300_000], ["t6", "5m+", Infinity]];

async function detailNow(range: Range, device: Device, key: string, path: string | null): Promise<PageDetail | null> {
  const tpl = await storeTemplates();
  const bare = pageType(key);
  if (!bare) return null;
  const type = withDefaultNames(bare, tpl);
  const b = utcBounds(range);
  const only = path ? Prisma.sql`pe.grp = ${key} AND pe.np = ${path}` : Prisma.sql`pe.grp = ${key}`;
  const timeKey = Prisma.sql`CASE ${Prisma.join(TIME_BUCKETS.filter(([, , max]) => Number.isFinite(max)).map(([k, , max]) => Prisma.sql`WHEN ms < ${max} THEN ${k}`), " ")} ELSE 't6' END`;
  // How far down, in steps of 10% of the page (0 = didn't scroll past the first tenth, 100 = the very bottom).
  const scrollKey = Prisma.sql`LEAST(floor(sc / 10) * 10, 100)::int`;
  const evOnly = path ? Prisma.sql`x.np = ${path}` : Prisma.sql`${GROUP_OF(Prisma.sql`x.np`)} = ${key}`;
  const evScope = Prisma.sql`e.ts >= ${b.gte} AND e.ts < ${b.lt} AND ${HUMAN} ${deviceSql(device)} AND s.id NOT LIKE 'ck%'`;

  const [rows, flows, clicks, searches, speed, list] = await Promise.all([
    timedSql`WITH ${visitPages(range, device)}, v AS (
        SELECT pe.*, ${dayOf(Prisma.sql`pe.ts`)} dy, ${timeKey} tb, ${scrollKey} sb FROM pe WHERE ${only}
      )
      SELECT GROUPING(np)::int gn, GROUPING(devc)::int gd, GROUPING(ch)::int gc, GROUPING(dy)::int gy, GROUPING(tb)::int gt, GROUPING(sb)::int gs,
             np, devc, ch, dy, tb, sb, ${STATS}
        FROM v GROUP BY GROUPING SETS ((), (np), (devc), (ch), (dy), (tb), (sb), (devc, sb))`,
    timedSql`WITH ${visitPages(range, device)}
      SELECT 'from' dir, prv nb, COUNT(DISTINCT sid)::int n FROM seq WHERE ${path ? Prisma.sql`np = ${path}` : Prisma.sql`grp = ${key}`} GROUP BY 2
      UNION ALL
      SELECT 'to' dir, nxt nb, COUNT(DISTINCT sid)::int n FROM seq WHERE ${path ? Prisma.sql`np = ${path}` : Prisma.sql`grp = ${key}`} GROUP BY 2`,
    timedSql`WITH x AS (
        SELECT e.type, e."sessionId" sid, ${EV_NP} np, e.props->>'text' txt, e.props->>'el' el
          FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
         WHERE e.type IN ('click', 'rage_click', 'dead_click', 'js_error') AND ${evScope}
      )
      SELECT type, CASE WHEN type = 'js_error' THEN '' ELSE COALESCE(txt, '') END txt, CASE WHEN type = 'js_error' THEN '' ELSE COALESCE(split_part(el, '.', 1) || CASE WHEN el LIKE '%.%' THEN '.' || split_part(el, '.', 2) ELSE '' END, '') END el,
             COUNT(*)::int n, COUNT(DISTINCT sid)::int visits, COUNT(DISTINCT (sid, np))::int views
        FROM x WHERE ${evOnly} GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 400`,
    key === "search" || (path ?? "").startsWith("/search")
      ? timedSql`SELECT lower(trim(e.props->>'q')) q, COUNT(DISTINCT e."sessionId")::int n, COUNT(DISTINCT e."sessionId") FILTER (WHERE e.props->>'results' = '0')::int zero
          FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
         WHERE e.type = 'search_submitted' AND ${evScope} AND COALESCE(trim(e.props->>'q'), '') <> '' GROUP BY 1 ORDER BY 2 DESC LIMIT 40`
      : Promise.resolve([]),
    timedSql`WITH x AS (
        SELECT CASE WHEN s.device IN ('mobile', 'tablet') THEN 'mobile' ELSE 'desktop' END devc, ${EV_NP} np, ${NUM("lcp")} lcp, ${NUM("inp")} inp
          FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
         WHERE e.type = 'web_vitals' AND ${evScope}
      )
      SELECT devc, percentile_cont(0.75) WITHIN GROUP (ORDER BY lcp) lcp, percentile_cont(0.75) WITHIN GROUP (ORDER BY inp) inp, COUNT(*)::int n
        FROM x WHERE ${evOnly} GROUP BY 1`,
    pagesList(range, device),
  ]);

  const pick = (f: (r: Record<string, unknown>) => boolean) => rows.filter(f);
  const all = pick((r) => [r.gn, r.gd, r.gc, r.gy, r.gt, r.gs].every((g) => n(g) === 1))[0];
  if (!all) return null;
  const pathRows = pick((r) => n(r.gn) === 0).sort((a, c) => n(c.visits) - n(a.visits)).slice(0, 300);
  const titles = await productTitles([...pathRows.map((r) => String(r.np)), ...(path ? [path] : []), ...flows.map((f) => String(f.nb ?? ""))]);

  const flowOut = (dir: "from" | "to") => {
    const byType = new Map<string, Flow>();
    const byPage: Flow[] = [];
    for (const f of flows.filter((x) => x.dir === dir)) {
      const nb = f.nb == null ? null : String(f.nb);
      const v = n(f.n);
      if (nb == null) { byType.set("_none", { key: "_none", label: dir === "from" ? "Came to the site on this page" : "Left the site", to: null, visits: v, kind: dir === "from" ? "entered" : "left" }); continue; }
      const t = typeOfPath(nb, tpl);
      const same = t === key;
      const tk = same ? (path && nb === path ? "_self" : "_same") : t;
      const pt0 = pageType(t), pt = pt0 && withDefaultNames(pt0, tpl);
      const label = tk === "_self" ? "Same page again (reloaded)" : tk === "_same" ? `Another ${(pt?.one ?? "page").toLowerCase()}` : pt?.label ?? nb;
      const cur = byType.get(tk);
      if (cur) cur.visits += v; else byType.set(tk, { key: tk, label, to: pt && tk !== "_self" && tk !== "_same" ? { type: t, path: null } : null, visits: v, kind: "type" });
      if (!(path && nb === path)) byPage.push({ key: nb, label: labelOfPath(nb, titles), to: pageType(t) ? { type: t, path: nb } : null, visits: v, kind: "page" });
    }
    return { types: [...byType.values()].sort((a, c) => c.visits - a.visits), pages: byPage.sort((a, c) => c.visits - a.visits).slice(0, 10) };
  };
  const from = flowOut("from"), to = flowOut("to");

  const clickRows: ClickRow[] = [], problems: ClickRow[] = [];
  let errors = 0;
  for (const c of clicks) {
    const kind = String(c.type);
    if (kind === "js_error") { errors += n(c.n); continue; }
    const row: ClickRow = { label: elementLabel(String(c.txt || ""), String(c.el || "")), el: String(c.el ?? ""), text: String(c.txt ?? ""), clicks: n(c.n), visits: n(c.visits), kind: kind as ClickRow["kind"] };
    (kind === "click" ? clickRows : problems).push(row);
  }

  const time = TIME_BUCKETS.map(([k, label]) => ({ key: k, label, n: n(pick((r) => n(r.gt) === 0 && r.tb === k)[0]?.msN) }));
  const scrollAt = (dev: string | null) => {
    const counts = new Map(pick((r) => n(r.gs) === 0 && (dev ? n(r.gd) === 0 && r.devc === dev : n(r.gd) === 1)).map((r) => [n(r.sb), n(r.scN)]));
    const total = [...counts.values()].reduce((a, c) => a + c, 0);
    // Share that got at least this far down: everyone who stopped at this step or further.
    return { total, reached: Array.from({ length: 11 }, (_, i) => { let k = 0; for (const [d, c] of counts) if (d >= i * 10) k += c; return total ? k / total : 0; }) };
  };
  const scroll = { all: scrollAt(null), mobile: scrollAt("mobile"), desktop: scrollAt("desktop") };

  return {
    type, path, pathLabel: path ? labelOfPath(path, titles) : null,
    stats: toStats(all), site: list.site,
    pages: path ? [] : pathRows.map((r) => ({ ...toStats(r), key, label: labelOfPath(String(r.np), titles), pages: 1, topPath: String(r.np) })),
    devices: pick((r) => n(r.gd) === 0 && n(r.gs) === 1 && r.devc !== "other").map((r) => ({ ...toStats(r), key: String(r.devc) })),
    sources: pick((r) => n(r.gc) === 0).map((r) => ({ ...toStats(r), key: String(r.ch) })).sort((a, c) => c.visits - a.visits).slice(0, 12),
    days: pick((r) => n(r.gy) === 0).map((r) => ({ ...toStats(r), key: String(r.dy) })).sort((a, c) => a.key.localeCompare(c.key)),
    time, scroll,
    cameFrom: from.types, wentTo: to.types, nextPages: to.pages,
    clicks: clickRows.slice(0, 25), problems: problems.slice(0, 12), clickedViews: n(all.clicked), errors,
    searches: searches.map((s) => ({ q: String(s.q), n: n(s.n), zero: n(s.zero) })),
    speed: speed.map((s) => ({ devc: String(s.devc), lcp: s.lcp == null ? null : Number(s.lcp), inp: s.inp == null ? null : Number(s.inp), n: n(s.n) })),
  };
}

export function pageDetail(range: Range, device: Device, key: string, path: string | null) {
  return cached(`pages:one:${range.from}:${range.to}:${device}:${key}:${path ?? ""}`, 120_000, () => detailNow(range, device, key, path));
}
/** Just the headline numbers, for the comparison dates. */
async function headNow(range: Range, device: Device, key: string, path: string | null): Promise<(PageStats & { siteNoBuy: number }) | null> {
  const only = path ? Prisma.sql`pe.grp = ${key} AND pe.np = ${path}` : Prisma.sql`pe.grp = ${key}`;
  const [r] = await timedSql`WITH ${visitPages(range, device)}
    SELECT ${STATS}, (SELECT COUNT(DISTINCT sid) FILTER (WHERE NOT bought) FROM pe)::int "siteNoBuy" FROM pe WHERE ${only}`;
  return r && n(r.visits) ? { ...toStats(r), siteNoBuy: n(r.siteNoBuy) } : null;
}
export function pageHead(range: Range, device: Device, key: string, path: string | null) {
  return cached(`pages:head:${range.from}:${range.to}:${device}:${key}:${path ?? ""}`, 120_000, () => headNow(range, device, key, path));
}

// ------------------------------------------------------------------ names

async function productTitles(paths: string[]): Promise<Map<string, string>> {
  const handles = new Set<string>();
  for (const p of paths) { const m = /^\/products\/([^/?]+)/.exec(p); if (m) handles.add(m[1]); }
  if (!handles.size) return new Map();
  const prods = await prisma.product.findMany({ where: { handle: { in: [...handles] } }, select: { handle: true, title: true } });
  return new Map(prods.map((p) => [p.handle ?? "", p.title]));
}
/** A page's readable name: the product's own title, the collection's name, "Checkout"... */
export function labelOfPath(np: string, titles: Map<string, string>): string {
  if (np === "/checkout") return "Checkout";
  if (np === "/checkout/done") return "Order confirmation";
  if (np === "/" || np === "") return "Home page";
  if (np === "/cart") return "Cart";
  if (np.startsWith("/account")) return np === "/account/login" ? "Sign in" : np === "/account/register" ? "Create account" : "Account";
  if (np === "/search") return "Search results";
  const word = (h: string) => nice(safeDecode(h));
  const prod = /^\/products\/([^/]+)/.exec(np);
  if (prod) return titles.get(prod[1]) ?? word(prod[1]);
  const coll = /^\/collections\/([^/]+)/.exec(np);
  if (coll) return coll[1] === "all" ? "All products" : word(coll[1]);
  if (np === "/collections") return "All collections";
  const page = /^\/pages\/([^/]+)/.exec(np);
  if (page) return word(page[1]);
  const post = /^\/blogs\/[^/]+\/([^/]+)/.exec(np);
  if (post) return word(post[1]);
  const blog = /^\/blogs\/([^/]+)/.exec(np);
  if (blog) return word(blog[1]);
  const pol = /^\/policies\/([^/]+)/.exec(np);
  if (pol) return word(pol[1]);
  return np;
}

/** Share of a whole, safe for zero. */
export const share = (a: number, b: number) => (b > 0 ? a / b : 0);

/** For Recordings: the visit opened this page type ("product", "p-custom-pack"...) or this one page ("/products/x").
 *  Needs WebSession as s. Returns null for a value that is neither. */
export function seenPageSql(value: string): Prisma.Sql | null {
  const isPath = value.startsWith("/");
  if (!isPath && !pageType(value)) return null;
  const np = Prisma.sql`(${EV_NP})`;
  const match = isPath ? Prisma.sql`${np} = ${normPath(value)}` : Prisma.sql`${GROUP_OF(np)} = ${value}`;
  return Prisma.sql`EXISTS (SELECT 1 FROM "Event" e WHERE e."sessionId" = s.id AND e.type IN ('page_view', 'ck_page') AND ${match})`;
}
/** How Recordings names the page filter: "Product pages", or the page's own path. */
export function seenPageLabel(value: string): string {
  return value.startsWith("/") ? normPath(value) : pageType(value)?.label ?? value;
}
