// The Summary page's layout: a list of blocks (number tiles, charts, metric tables and fixed panels) on a
// 12-column grid. Each person's own layout is saved in the Setting table under "home_layout:<viewer id>"; the
// default for everyone else under "home_layout"; with neither, the standard layout below. This file has no
// server imports so the editor in the browser can use it too.
import { z } from "zod";
import type { CardDef } from "./metrics";

export const LAYOUT_KEY = "home_layout";
export const personalLayoutKey = (viewer: string) => `${LAYOUT_KEY}:${viewer}`;
export const COLS = 12;

const id = z.string().regex(/^[a-z0-9_-]{1,40}$/i);
const width = z.number().int().min(1).max(COLS);
const metricKey = z.string().regex(/^[a-zA-Z0-9_]{1,40}$/);
const title = z.string().max(80);

export const BlockSchema = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("metric"), w: width, metric: metricKey }),
  z.object({ id, type: z.literal("chart"), w: width, title, metrics: z.array(metricKey).min(1).max(4), style: z.enum(["line", "bars"]), h: z.enum(["s", "m", "l"]) }),
  z.object({ id, type: z.literal("table"), w: width, title, metrics: z.array(metricKey).min(1).max(40) }),
  z.object({ id, type: z.literal("platforms"), w: width }),
  z.object({ id, type: z.literal("attribution"), w: width }),
  z.object({ id, type: z.literal("worth"), w: width }),
  z.object({ id, type: z.literal("heading"), w: width, title }),
]);
export const LayoutSchema = z.object({ v: z.literal(1), blocks: z.array(BlockSchema).max(80) });

export type Block = z.infer<typeof BlockSchema>;
export type BlockType = Block["type"];
export type Layout = z.infer<typeof LayoutSchema>;

/** Narrowest each kind of block may get (in twelfths of the page width). */
export const MIN_W: Record<BlockType, number> = { metric: 2, chart: 3, table: 3, platforms: 6, attribution: 6, worth: 3, heading: 2 };
export const BLOCK_NAMES: Record<BlockType, string> = {
  metric: "Number tile", chart: "Chart", table: "Metric table", platforms: "Ad platforms table", attribution: "Attributed revenue by channel", worth: "Worth a look", heading: "Section title",
};
export const WIDTHS: { w: number; label: string }[] = [
  { w: 2, label: "1/6" }, { w: 3, label: "1/4" }, { w: 4, label: "1/3" }, { w: 6, label: "1/2" }, { w: 8, label: "2/3" }, { w: 9, label: "3/4" }, { w: 12, label: "Full" },
];
export const CHART_HEIGHT = { s: 180, m: 260, l: 360 } as const;

/** Metrics that also have a day-by-day series, so they can be drawn on a chart. */
export const DAILY_METRICS = [
  "netSales", "totalSales", "orders", "aov", "newCustomers", "cogs", "grossProfit", "shippingCost", "paymentFees", "channelFees", "adSpend", "contribution", "mer",
  "metaSpend", "googleSpend", "tiktokSpend", "visitors", "sessions", "sessionCvr",
] as const;
export const isDaily = (k: string) => (DAILY_METRICS as readonly string[]).includes(k);

/** Which page a metric opens when you click it. */
const PAGE_BY_KEY: Record<string, string> = {
  newCustomers: "/customers", returningCustomers: "/customers", newRevenue: "/customers/ltv", returningRevenue: "/customers/reorder",
  units: "/products", returns: "/products", refundRate: "/products", discounts: "/products", grossSales: "/products",
  cogs: "/products", costCoverage: "/costs", shippingCost: "/costs", paymentFees: "/costs", channelFees: "/costs", expenses: "/costs",
  grossProfit: "/products", grossMargin: "/products", contribution: "/marketing", contributionMargin: "/marketing", netProfit: "/costs", netMargin: "/costs", profitPerOrder: "/costs",
  adSpend: "/marketing", atcRate: "/funnel", checkoutRate: "/funnel", checkoutCompletion: "/funnel",
  emailRevenue: "/marketing/email", emailClicks: "/marketing/email", emailRecipients: "/marketing/email", smsRevenue: "/marketing/sms",
};
const PAGE_BY_SECTION: Record<string, string> = {
  Store: "/marketing", Profit: "/costs", Marketing: "/marketing", Meta: "/marketing/meta", "Google Ads": "/marketing/google", TikTok: "/marketing/tiktok", Website: "/site", "Email & SMS": "/email",
};
export const PAGE_NAMES: Record<string, string> = {
  "/customers": "Customers", "/customers/ltv": "Lifetime value", "/customers/reorder": "Due to reorder", "/products": "Products", "/costs": "Costs",
  "/marketing": "Marketing channels", "/marketing/meta": "Meta Ads", "/marketing/google": "Google Ads", "/marketing/tiktok": "TikTok Ads", "/marketing/email": "Email",
  "/marketing/sms": "SMS", "/funnel": "Funnel details", "/site": "Website", "/email": "Email & SMS",
};

/** The page a metric drills down to, keeping the date filters (`keep` is "?range=..."). */
export function metricHref(def: Pick<CardDef, "key" | "section">, keep = ""): string {
  const page = PAGE_BY_KEY[def.key] ?? PAGE_BY_SECTION[def.section] ?? "/marketing";
  return page + keep;
}
export const metricPageName = (def: Pick<CardDef, "key" | "section">) => PAGE_NAMES[metricHref(def)] ?? "details";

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
      { id: "attribution-0", type: "attribution", w: 12 },
    ],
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
  return { v: 1, blocks };
}
