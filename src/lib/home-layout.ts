// The Summary page's layout: a list of blocks (number tiles, charts, metric tables and fixed panels) on a
// 12-column grid. Each person's own layout is saved in the Setting table under "home_layout:<viewer id>"; the
// default for everyone else under "home_layout"; with neither, the standard layout below. This file has no
// server imports so the editor in the browser can use it too.
import { z } from "zod";
import type { CardDef } from "./metrics";

export const LAYOUT_KEY = "home_layout";
export const personalLayoutKey = (viewer: string) => `${LAYOUT_KEY}:${viewer}`;
/** Lines a person ticked on Home charts with the "Lines" button: { [chart block id]: metric keys }. */
export const chartLinesKey = (viewer: string) => `chart_lines:${viewer}`;
export const COLS = 12;
/** Most lines one chart can show at once (one colour each). */
export const MAX_LINES = 8;

const id = z.string().regex(/^[a-z0-9_-]{1,40}$/i);
const width = z.number().int().min(1).max(COLS);
const metricKey = z.string().regex(/^[a-zA-Z0-9_]{1,40}$/);
const title = z.string().max(80);

/** The overview sections under the headline numbers, in the order the standard Home shows them. */
export const OVERVIEW = ["todo", "channels", "emailCard", "metaCard", "googleCard", "leaving", "paths", "searches", "firstPages", "products", "customers", "states", "times"] as const;
export type OverviewType = (typeof OVERVIEW)[number];
/** What a section title says beside its name: the dates, the sales ads need to pay for themselves, or since when visits are counted. */
export const HEAD_SUBS = ["dates", "ads", "site"] as const;
export type HeadSub = (typeof HEAD_SUBS)[number];

const overview = <T extends OverviewType>(type: T) => z.object({ id, type: z.literal(type), w: width });
const OVERVIEW_BLOCKS = [
  overview("todo"), overview("channels"), overview("emailCard"), overview("metaCard"), overview("googleCard"), overview("leaving"), overview("paths"),
  overview("searches"), overview("firstPages"), overview("products"), overview("customers"), overview("states"), overview("times"),
] as const;

export const BlockSchema = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("metric"), w: width, metric: metricKey }),
  z.object({ id, type: z.literal("chart"), w: width, title, metrics: z.array(metricKey).min(1).max(MAX_LINES), style: z.enum(["line", "bars"]), h: z.enum(["s", "m", "l"]) }),
  z.object({ id, type: z.literal("table"), w: width, title, metrics: z.array(metricKey).min(1).max(40) }),
  z.object({ id, type: z.literal("platforms"), w: width }),
  z.object({ id, type: z.literal("attribution"), w: width }),
  z.object({ id, type: z.literal("worth"), w: width }),
  z.object({ id, type: z.literal("metaAds"), w: width }),
  z.object({ id, type: z.literal("googleAds"), w: width }),
  z.object({ id, type: z.literal("heading"), w: width, title, sub: z.enum(HEAD_SUBS).optional() }),
  ...OVERVIEW_BLOCKS,
  // A chart or table from a custom report, drawn live from the report (so changes to it show here too).
  z.object({ id, type: z.literal("report"), w: width, reportId: z.string().regex(/^[a-z0-9]{8,40}$/i), blockId: id }),
  // A card from the person's own My cards (Reports page), drawn live from the saved card.
  z.object({ id, type: z.literal("card"), w: width, cardId: z.string().regex(/^[a-z0-9]{8,40}$/i) }),
]);
/**
 * `added`: blocks that came out after a layout was saved and were put into it once (see withNewBlocks), so a block the
 * person then takes off stays off.
 */
export const LayoutSchema = z.object({ v: z.literal(1), blocks: z.array(BlockSchema).max(120), added: z.array(z.string().max(40)).max(40).optional() });

export type Block = z.infer<typeof BlockSchema>;
export type BlockType = Block["type"];
export type Layout = z.infer<typeof LayoutSchema>;

/** Narrowest each kind of block may get (in twelfths of the page width). */
export const MIN_W: Record<BlockType, number> = { metric: 2, chart: 3, table: 3, platforms: 6, attribution: 6, worth: 3, heading: 2, metaAds: 8, googleAds: 8, report: 3, card: 3,
  todo: 3, channels: 6, emailCard: 4, metaCard: 4, googleCard: 4, leaving: 5, paths: 4, searches: 5, firstPages: 4, products: 6, customers: 3, states: 6, times: 4 };
export const BLOCK_NAMES: Record<BlockType, string> = {
  metric: "Number tile", chart: "Chart", table: "Metric table", platforms: "Ad platforms table", attribution: "Attributed revenue by channel", worth: "Worth a look", heading: "Section title",
  metaAds: "Meta ads: best and worst", googleAds: "Google Ads: best and worst", report: "Chart from a report", card: "Saved card",
  todo: "What to do next", channels: "Sales by channel", emailCard: "Email and texts", metaCard: "Meta Ads", googleCard: "Google Ads", leaving: "Where shoppers leave", paths: "Path to purchase",
  searches: "What people searched on Google", firstPages: "First pages people land on", products: "Products", customers: "New and returning customers", states: "Sales by state", times: "Best days and hours",
};
/** Blocks that can go in the default for everyone (a saved card is private to whoever saved it). */
export const SHARED_ONLY = (b: Block) => b.type !== "card";
export const WIDTHS: { w: number; label: string }[] = [
  { w: 2, label: "1/6" }, { w: 3, label: "1/4" }, { w: 4, label: "1/3" }, { w: 5, label: "5/12" }, { w: 6, label: "1/2" }, { w: 7, label: "7/12" }, { w: 8, label: "2/3" }, { w: 9, label: "3/4" }, { w: 12, label: "Full" },
];
/** Our six headline numbers, used when nobody has picked their own in Settings. */
export const DEFAULT_STRIP = ["netSales", "orders", "aov", "adSpend", "mer", "contribution"];
export const CHART_HEIGHT = { s: 180, m: 260, l: 360 } as const;

/**
 * The lines a chart can show, as the "Lines" picker on a chart lists them. One chart only ever shows lines in one unit
 * (dollars with dollars, counts with counts), so the picker offers the lines in the chart's unit: for a dollar chart,
 * the revenue lines first and the other dollar lines under "More lines". Every key here has a day-by-day series in
 * lib/home-data.ts that follows the same rules as its total.
 */
export const CHART_MAIN = ["netSales", "totalSales", "grossSales", "newRevenue", "returningRevenue", "metaRevenue", "googleRevenue", "affiliateRevenue", "klaviyoCredited", "emailRevenue", "smsRevenue", "adSpend", "cogs", "contribution"];
export const CHART_MORE: { group: string; keys: string[] }[] = [
  { group: "Ad revenue", keys: ["tiktokRevenue", "metaPlatRevenue", "googlePlatRevenue", "tiktokPlatRevenue"] },
  { group: "Costs", keys: ["shippingCost", "paymentFees", "channelFees", "discounts", "returns", "metaSpend", "googleSpend", "tiktokSpend"] },
  { group: "Profit", keys: ["grossProfit", "netProfit"] },
  { group: "Per order and per customer", keys: ["aov", "ncac"] },
  { group: "Orders and customers", keys: ["orders", "units", "newCustomers", "returningCustomers"] },
  { group: "Website", keys: ["visitors", "newVisitors", "sessions"] },
  { group: "Rates", keys: ["sessionCvr", "atcRate", "checkoutRate", "grossMargin", "netMargin"] },
  { group: "Per ad dollar", keys: ["mer", "poas", "ncroas"] },
];
/**
 * Lines only known per day: Klaviyo and the ad platforms' own purchase reports come as whole days. A one-day chart is
 * drawn by hour, so it leaves them out (the Lines picker says so). Ad spend and what depends on it do have hours.
 */
export const DAY_ONLY = ["emailRevenue", "smsRevenue", "metaPlatRevenue", "googlePlatRevenue", "tiktokPlatRevenue"];
export const DAILY_METRICS = [...CHART_MAIN, ...CHART_MORE.flatMap((g) => g.keys)];
export const isDaily = (k: string) => (DAILY_METRICS as readonly string[]).includes(k);

/** Which page a metric opens when you click it. */
const PAGE_BY_KEY: Record<string, string> = {
  newCustomers: "/customers", returningCustomers: "/customers", newRevenue: "/customers/ltv", returningRevenue: "/customers/reorder",
  units: "/products", returns: "/products", refundRate: "/products", discounts: "/discounts", grossSales: "/products",
  cogs: "/products", costCoverage: "/costs", shippingCost: "/profit", paymentFees: "/profit", channelFees: "/profit", expenses: "/profit",
  grossProfit: "/profit", grossMargin: "/profit", contribution: "/profit", contributionMargin: "/profit", netProfit: "/profit", netMargin: "/profit", profitPerOrder: "/profit",
  adSpend: "/marketing", affiliateRevenue: "/marketing/affiliates", atcRate: "/funnel", checkoutRate: "/funnel", checkoutCompletion: "/funnel",
  klaviyoCredited: "/marketing/email", emailRevenue: "/marketing/email", emailClicks: "/marketing/email", emailRecipients: "/marketing/email", smsRevenue: "/marketing/sms",
};
const PAGE_BY_SECTION: Record<string, string> = {
  Store: "/marketing", Profit: "/profit", Marketing: "/marketing", Meta: "/marketing/meta", "Google Ads": "/marketing/google", TikTok: "/marketing/tiktok", Website: "/site", "Email & SMS": "/email",
};
export const PAGE_NAMES: Record<string, string> = {
  "/customers": "Customers", "/customers/ltv": "Lifetime value", "/customers/reorder": "Due to reorder", "/products": "Products", "/costs": "Costs", "/profit": "Profit", "/discounts": "Discounts",
  "/marketing": "Channels & attribution", "/marketing/meta": "Meta Ads", "/marketing/google": "Google Ads", "/marketing/tiktok": "TikTok Ads", "/marketing/email": "Email",
  "/marketing/sms": "SMS", "/marketing/affiliates": "Affiliates & influencers", "/funnel": "Funnel", "/site": "Website", "/email": "Email & SMS",
};

/** The page a metric drills down to, keeping the date filters (`keep` is "?range=..."). */
export function metricHref(def: Pick<CardDef, "key" | "section">, keep = ""): string {
  const page = PAGE_BY_KEY[def.key] ?? PAGE_BY_SECTION[def.section] ?? "/marketing";
  return page + keep;
}
export const metricPageName = (def: Pick<CardDef, "key" | "section">) => PAGE_NAMES[metricHref(def)] ?? "details";

/** How wide a report chart or saved card starts out on Home. */
export const homeWidth = (w: number) => (w >= 8 ? 12 : w <= 4 ? 4 : 6);

let n = 0;
export const newId = (type: string) => `${type}-${Date.now().toString(36)}${(n++).toString(36)}`;

/** The overview below the headline tiles and the daily chart: a title, then its sections. */
const SECTIONS: { title: string; sub: HeadSub; blocks: [OverviewType, number][] }[] = [
  { title: "Where sales come from", sub: "dates", blocks: [["channels", 12]] },
  { title: "How your marketing is doing", sub: "ads", blocks: [["emailCard", 4], ["metaCard", 4], ["googleCard", 4]] },
  { title: "What shoppers do on the website", sub: "site", blocks: [["leaving", 7], ["paths", 5], ["searches", 7], ["firstPages", 5]] },
  { title: "Products and customers", sub: "dates", blocks: [["products", 8], ["customers", 4]] },
  { title: "Where and when people buy", sub: "dates", blocks: [["states", 7], ["times", 5]] },
];
const overviewBlocks = (): Block[] => SECTIONS.flatMap((s, i) => [
  { id: `section-${i}`, type: "heading" as const, w: 12, title: s.title, sub: s.sub },
  ...s.blocks.map(([type, w]) => ({ id: `${type}-0`, type, w }) as Block),
]);

/**
 * The standard Home page: the headline tiles, the daily chart beside "What to do next", then an overview of channels,
 * marketing, the website, products, customers and places. It stays an overview: single ads, emails and searches are on
 * their own pages. The metric tables and the older ad tables can be added with Customize ("Tables and panels").
 */
export function defaultLayout(strip: string[]): Layout {
  return {
    v: 1,
    blocks: [
      ...strip.map((m, i) => ({ id: `metric-${i}`, type: "metric" as const, w: 2, metric: m })),
      { id: "chart-0", type: "chart", w: 8, title: "Performance by day", metrics: ["netSales", "adSpend", "contribution"], style: "line", h: "m" },
      { id: "todo-0", type: "todo", w: 4 },
      ...overviewBlocks(),
    ],
    added: [...NEW_BLOCKS],
  };
}

/**
 * Changes to Home made after people had saved their own layouts, marked in a layout's `added` once it has them.
 * "metaAds" and "googleAds" were the best-and-worst ad tables; "overview" is the December 2026 Home, which replaces them;
 * "numbers" is the set of number tiles in NUMBER_TILES.
 */
export const NEW_BLOCKS = ["metaAds", "googleAds", "overview", "numbers"] as const;
/** Number tiles a saved layout gets once, after its own tiles; the ones it already has are not repeated. */
export const NUMBER_TILES = ["adSpend", "mer", "netMargin", "ncroas", "metaRevenue", "googleRevenue", "klaviyoCredited", "visitors", "newVisitors"];
/** The panels the overview replaces. */
const REPLACED = new Set<BlockType>(["worth", "platforms", "attribution", "metaAds", "googleAds"]);

/**
 * Give a layout saved before the overview came out the new Home, once: the person's own tiles, charts, tables, titles and
 * saved cards stay as they arranged them, the panels the overview replaces go, "What to do next" goes beside the first
 * chart, and the overview sections follow. Marked in `added`, so whatever they change with Customize afterwards stays.
 */
export function withNewBlocks(layout: Layout): Layout {
  const added = [...new Set([...(layout.added ?? []), ...NEW_BLOCKS])];
  const withTiles = layout.added?.includes("numbers") ? layout : { ...layout, blocks: withNumberTiles(layout.blocks) };
  if (layout.added?.includes("overview")) return { ...withTiles, added };
  const fresh = new Set<string>([...OVERVIEW]);
  const blocks = withTiles.blocks.filter((b) => !REPLACED.has(b.type) && !fresh.has(b.type));
  const ids = new Set(blocks.map((b) => b.id));
  const own = (b: Block): Block => {
    let id = b.id, k = 0;
    while (ids.has(id)) id = `${b.id}-${++k}`;
    ids.add(id);
    return { ...b, id };
  };
  const i = blocks.findIndex((b) => b.type === "chart"), beside = i >= 0 && blocks[i].w <= 8 ? Math.max(MIN_W.todo, COLS - blocks[i].w) : COLS;
  blocks.splice(i >= 0 ? i + 1 : blocks.length, 0, own({ id: "todo-0", type: "todo", w: beside > 6 && beside < COLS ? 6 : beside }));
  return { ...layout, blocks: [...blocks, ...overviewBlocks().map(own)], added };
}

/**
 * Every block stays where and as wide as it is; the missing NUMBER_TILES go right after the first run of tiles. The new
 * tiles on the last row share its free width, so the row ends flush.
 */
function withNumberTiles(blocks: Block[]): Block[] {
  const have = new Set(blocks.flatMap((b) => (b.type === "metric" ? [b.metric] : [])));
  const ids = new Set(blocks.map((b) => b.id));
  const fresh = NUMBER_TILES.filter((m) => !have.has(m) && !ids.has(`number-${m}`)).map((m) => ({ id: `number-${m}`, type: "metric" as const, w: 2, metric: m }));
  const first = blocks.findIndex((b) => b.type === "metric");
  let end = Math.max(0, first);
  while (first >= 0 && blocks[end]?.type === "metric") end++;
  let x = 0, row: typeof fresh = [];
  const place = (w: number) => { if (x + w > COLS) { x = 0; row = []; } x += w; };
  for (const b of blocks.slice(Math.max(0, first), end)) place(b.w);
  for (const b of fresh) { place(b.w); row.push(b); }
  for (let i = 0, left = COLS - x; row.length && left > 0; left--, i = (i + 1) % row.length) row[row.length - 1 - i].w++;
  return [...blocks.slice(0, end), ...fresh, ...blocks.slice(end)];
}

/** Put a person's ticked chart lines onto a layout's charts (unknown metrics dropped; a chart left empty keeps its own). */
export function withChartLines(layout: Layout, raw: unknown, known: Set<string>): Layout {
  if (!raw || typeof raw !== "object") return layout;
  const picks = raw as Record<string, unknown>;
  return {
    ...layout,
    blocks: layout.blocks.map((b) => {
      const want = b.type === "chart" ? picks[b.id] : undefined;
      if (b.type !== "chart" || !Array.isArray(want)) return b;
      const metrics = [...new Set(want.filter((k): k is string => typeof k === "string" && known.has(k) && isDaily(k)))].slice(0, MAX_LINES);
      return metrics.length ? { ...b, metrics } : b;
    }),
  };
}

/** Read a saved layout, dropping metrics that no longer exist. Returns null when nothing valid is saved. */
export function cleanLayout(raw: unknown, known: Set<string>): Layout | null {
  const p = LayoutSchema.safeParse(raw);
  if (!p.success) return null;
  const blocks: Block[] = [];
  const seen = new Set<string>();
  for (const b of p.data.blocks) {
    if (seen.has(b.id)) continue;
    seen.add(b.id);
    const w = Math.max(MIN_W[b.type], b.w);
    if (b.type === "metric") { if (known.has(b.metric)) blocks.push({ ...b, w }); continue; }
    if (b.type === "chart") { const metrics = b.metrics.filter((m) => known.has(m) && isDaily(m)); if (metrics.length) blocks.push({ ...b, w, metrics }); continue; }
    if (b.type === "table") { const metrics = b.metrics.filter((m) => known.has(m)); if (metrics.length) blocks.push({ ...b, w, metrics }); continue; }
    blocks.push({ ...b, w });
  }
  return { v: 1, blocks, ...(p.data.added ? { added: p.data.added } : {}) };
}
