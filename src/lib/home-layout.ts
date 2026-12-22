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

export const BlockSchema = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("metric"), w: width, metric: metricKey }),
  z.object({ id, type: z.literal("chart"), w: width, title, metrics: z.array(metricKey).min(1).max(MAX_LINES), style: z.enum(["line", "bars"]), h: z.enum(["s", "m", "l"]) }),
  z.object({ id, type: z.literal("table"), w: width, title, metrics: z.array(metricKey).min(1).max(40) }),
  z.object({ id, type: z.literal("platforms"), w: width }),
  z.object({ id, type: z.literal("attribution"), w: width }),
  z.object({ id, type: z.literal("worth"), w: width }),
  z.object({ id, type: z.literal("metaAds"), w: width }),
  z.object({ id, type: z.literal("googleAds"), w: width }),
  z.object({ id, type: z.literal("heading"), w: width, title }),
  // A chart or table from a custom report, drawn live from the report (so changes to it show here too).
  z.object({ id, type: z.literal("report"), w: width, reportId: z.string().regex(/^[a-z0-9]{8,40}$/i), blockId: id }),
  // A card from the person's own My cards (Reports page), drawn live from the saved card.
  z.object({ id, type: z.literal("card"), w: width, cardId: z.string().regex(/^[a-z0-9]{8,40}$/i) }),
]);
/**
 * `added`: blocks that came out after a layout was saved and were put into it once (see withNewBlocks), so a block the
 * person then takes off stays off.
 */
export const LayoutSchema = z.object({ v: z.literal(1), blocks: z.array(BlockSchema).max(80), added: z.array(z.string().max(40)).max(40).optional() });

export type Block = z.infer<typeof BlockSchema>;
export type BlockType = Block["type"];
export type Layout = z.infer<typeof LayoutSchema>;

/** Narrowest each kind of block may get (in twelfths of the page width). */
export const MIN_W: Record<BlockType, number> = { metric: 2, chart: 3, table: 3, platforms: 6, attribution: 6, worth: 3, heading: 2, metaAds: 8, googleAds: 8, report: 3, card: 3 };
export const BLOCK_NAMES: Record<BlockType, string> = {
  metric: "Number tile", chart: "Chart", table: "Metric table", platforms: "Ad platforms table", attribution: "Attributed revenue by channel", worth: "Worth a look", heading: "Section title",
  metaAds: "Meta ads: best and worst", googleAds: "Google Ads: best and worst", report: "Chart from a report", card: "Saved card",
};
/** Blocks that can go in the default for everyone (a saved card is private to whoever saved it). */
export const SHARED_ONLY = (b: Block) => b.type !== "card";
export const WIDTHS: { w: number; label: string }[] = [
  { w: 2, label: "1/6" }, { w: 3, label: "1/4" }, { w: 4, label: "1/3" }, { w: 6, label: "1/2" }, { w: 8, label: "2/3" }, { w: 9, label: "3/4" }, { w: 12, label: "Full" },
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
export const CHART_MAIN = ["netSales", "totalSales", "grossSales", "newRevenue", "returningRevenue", "metaRevenue", "googleRevenue", "affiliateRevenue", "emailRevenue", "smsRevenue", "adSpend", "cogs", "contribution"];
export const CHART_MORE: { group: string; keys: string[] }[] = [
  { group: "Ad revenue", keys: ["tiktokRevenue", "metaPlatRevenue", "googlePlatRevenue", "tiktokPlatRevenue"] },
  { group: "Costs", keys: ["shippingCost", "paymentFees", "channelFees", "discounts", "returns", "metaSpend", "googleSpend", "tiktokSpend"] },
  { group: "Profit", keys: ["grossProfit", "netProfit"] },
  { group: "Per order and per customer", keys: ["aov", "ncac"] },
  { group: "Orders and customers", keys: ["orders", "units", "newCustomers", "returningCustomers"] },
  { group: "Website", keys: ["visitors", "newVisitors", "sessions"] },
  { group: "Rates", keys: ["sessionCvr", "atcRate", "checkoutRate", "grossMargin"] },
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
  emailRevenue: "/marketing/email", emailClicks: "/marketing/email", emailRecipients: "/marketing/email", smsRevenue: "/marketing/sms",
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

/**
 * The standard Home page: the headline tiles, the daily chart beside "Worth a look" (unusual days and website
 * leaks), and the two channel panels. The per-section metric tables are left out to keep it short; anyone can add
 * them back with Customize ("Tables and panels").
 */
export function defaultLayout(strip: string[], withPlatforms = true): Layout {
  return {
    v: 1,
    blocks: [
      ...strip.map((m, i) => ({ id: `metric-${i}`, type: "metric" as const, w: 2, metric: m })),
      { id: "chart-0", type: "chart", w: 8, title: "Performance by day", metrics: ["netSales", "adSpend", "contribution"], style: "line", h: "m" },
      { id: "worth-0", type: "worth", w: 4 },
      ...(withPlatforms ? [{ id: "platforms-0", type: "platforms" as const, w: 12 }] : []),
      { id: "metaAds-0", type: "metaAds", w: 12 },
      { id: "googleAds-0", type: "googleAds", w: 12 },
      { id: "attribution-0", type: "attribution", w: 12 },
    ],
    added: [...NEW_BLOCKS],
  };
}

/** Blocks added to Home after people had saved their own layouts. Each is put into a saved layout once. */
export const NEW_BLOCKS = ["metaAds", "googleAds"] as const;

/**
 * Put blocks that came out after this layout was saved into it, once: the ad sections go right after the
 * "Ad platforms" table (or after the first chart, else at the end). Marked in `added` so a block the person removes
 * with Customize doesn't come back.
 */
export function withNewBlocks(layout: Layout): Layout {
  const done = new Set(layout.added ?? []);
  const missing = NEW_BLOCKS.filter((t) => !done.has(t) && !layout.blocks.some((b) => b.type === t));
  const added = [...new Set([...(layout.added ?? []), ...NEW_BLOCKS])];
  if (!missing.length) return { ...layout, added };
  const blocks = [...layout.blocks];
  const after = (t: BlockType) => blocks.findIndex((b) => b.type === t);
  let at = after("platforms") >= 0 ? after("platforms") + 1 : after("chart") >= 0 ? after("chart") + 1 : blocks.length;
  // Past the "Worth a look" box that sits beside the chart, so the new full-width sections start on their own row.
  while (at < blocks.length && blocks[at].type === "worth") at++;
  const ids = new Set(blocks.map((b) => b.id));
  for (const t of missing) {
    let id = `${t}-0`, k = 0;
    while (ids.has(id)) id = `${t}-${++k}`;
    ids.add(id);
    blocks.splice(at++, 0, { id, type: t, w: 12 });
  }
  return { ...layout, blocks, added };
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
