// The custom reports catalog: every number a report can show and every way it can be broken down.
// Browser-safe (no database code), so the builder, the AI and the server share one list and one set of rules.
// Wording comes from lib/glossary.ts where a term exists, so a number reads the same here as on every other page.
import { GLOSSARY, isTerm } from "../glossary";

/** Where a number's raw parts are read from. Each area is one table (or join) in the database; see engine.ts. */
export type Area = "sales" | "lines" | "orders" | "ads" | "credit" | "web";
export type Fmt = "money" | "int" | "pct" | "ratio" | "num" | "duration";
export type Grain = "day" | "week" | "month" | "hour" | "weekday";

export const GRAINS: { key: Grain; label: string }[] = [
  { key: "day", label: "Day" }, { key: "week", label: "Week" }, { key: "month", label: "Month" },
  { key: "hour", label: "Hour of day" }, { key: "weekday", label: "Day of week" },
];

export type DimDef = { key: string; label: string; areas: Area[]; group: string };

/** Breakdowns. A breakdown works for a number only when every area the number reads from has it. */
export const DIMS: DimDef[] = [
  { key: "product", label: "Product", areas: ["lines"], group: "Store" },
  { key: "salesChannel", label: "Sales channel", areas: ["sales", "lines", "orders", "credit"], group: "Store" },
  { key: "customerType", label: "New or returning", areas: ["sales", "lines", "orders", "credit"], group: "Store" },
  { key: "marketingChannel", label: "Marketing channel", areas: ["credit"], group: "Marketing" },
  { key: "platform", label: "Ad platform", areas: ["ads", "credit"], group: "Marketing" },
  { key: "campaign", label: "Campaign", areas: ["ads", "credit"], group: "Marketing" },
  { key: "trafficSource", label: "Traffic source", areas: ["web"], group: "Website" },
  { key: "device", label: "Device", areas: ["web"], group: "Website" },
  { key: "landingPage", label: "Landing page", areas: ["web"], group: "Website" },
  { key: "country", label: "Country", areas: ["web"], group: "Website" },
];

/** Grains each area can be bucketed by (ad platforms report whole days only). */
export const AREA_GRAINS: Record<Area, Grain[]> = {
  sales: ["day", "week", "month", "hour", "weekday"], lines: ["day", "week", "month", "hour", "weekday"],
  orders: ["day", "week", "month", "hour", "weekday"], credit: ["day", "week", "month", "hour", "weekday"],
  web: ["day", "week", "month", "hour", "weekday"], ads: ["day", "week", "month", "weekday"],
};

/** Why an area has no such breakdown, in plain words, for greyed-out items in the builder. */
const MISSING: Partial<Record<Area, string>> = {
  sales: "store totals (shipping, taxes) aren't kept per product",
  orders: "costs and customer counts are kept per order, not per product",
  ads: "ad platforms only report spend by platform and campaign",
  credit: "credit is given to marketing, not to products or pages",
  web: "website visits aren't tied to sales channels or campaigns",
  lines: "product sales are only broken down by product, sales channel and new vs returning",
};

/**
 * A part is one raw sum the engine reads; alternatives are tried in order (e.g. net sales comes from the order
 * ledger, or from product lines when a product breakdown or filter is used). `calc` turns the parts into the number.
 */
type Parts = Record<string, string[]>;
export type MetricDef = {
  key: string; label: string; fmt: Fmt; good: "up" | "down" | "neutral"; group: string;
  parts: Parts; calc: (p: Record<string, number>) => number | null;
  /** True when the number is a count of distinct people/visits, so sums of groups can be larger than the total. */
  distinct?: boolean;
};

const div = (a: number, b: number) => (b ? a / b : null);
const label = (k: string, fallback: string) => (isTerm(k) ? GLOSSARY[k].label : fallback);
const one = (key: string, alts: string[], fmt: Fmt, good: MetricDef["good"], group: string, fallback = key, distinct = false): MetricDef =>
  ({ key, label: label(key, fallback), fmt, good, group, parts: { v: alts }, calc: (p) => p.v, distinct });

const NET = ["sales.net", "lines.net"], GROSS = ["sales.gross", "lines.gross"], SPEND = ["ads.spend"];

export const METRICS: MetricDef[] = [
  // Store (Shopify's sales ledger, so totals match Shopify)
  one("totalSales", ["sales.total"], "money", "up", "Store"),
  one("netSales", NET, "money", "up", "Store"),
  one("grossSales", GROSS, "money", "up", "Store"),
  one("orders", ["sales.orders", "lines.orders"], "int", "up", "Store"),
  one("units", ["sales.units", "lines.units"], "int", "up", "Store"),
  one("discounts", ["sales.discounts", "lines.discounts"], "money", "down", "Store"),
  one("returns", ["sales.returns", "lines.returns"], "money", "down", "Store"),
  { key: "refundRate", label: label("refundRate", "Refund rate"), fmt: "pct", good: "down", group: "Store", parts: { r: ["sales.returns", "lines.returns"], g: GROSS }, calc: (p) => div(p.r, p.g) },
  one("shippingCharged", ["sales.shipping"], "money", "neutral", "Store"),
  one("taxes", ["sales.taxes"], "money", "neutral", "Store"),
  one("newRevenue", ["sales.newNet", "lines.newNet"], "money", "up", "Store"),
  one("returningRevenue", ["sales.retNet", "lines.retNet"], "money", "up", "Store"),
  { key: "aov", label: label("aov", "Average order"), fmt: "money", good: "up", group: "Store", parts: { n: ["sales.net"], o: ["orders.paidOrders"] }, calc: (p) => div(p.n, p.o) },
  { key: "unitsPerOrder", label: label("unitsPerOrder", "Units per order"), fmt: "num", good: "up", group: "Store", parts: { u: ["sales.units", "lines.units"], o: ["sales.orders", "lines.orders"] }, calc: (p) => div(p.u, p.o) },
  one("newCustomers", ["orders.newCustomers"], "int", "up", "Store", "New customers", true),
  one("returningCustomers", ["orders.returningCustomers"], "int", "up", "Store", "Returning customers", true),
  // Profit
  one("cogs", ["orders.cogs"], "money", "down", "Profit"),
  { key: "grossProfit", label: label("grossProfit", "Gross profit"), fmt: "money", good: "up", group: "Profit", parts: { n: ["sales.net"], s: ["sales.shipping"], c: ["orders.cogs"] }, calc: (p) => p.n + p.s - p.c },
  { key: "grossMargin", label: label("grossMargin", "Gross margin"), fmt: "pct", good: "up", group: "Profit", parts: { n: ["sales.net"], s: ["sales.shipping"], c: ["orders.cogs"] }, calc: (p) => div(p.n + p.s - p.c, p.n + p.s) },
  one("shippingCost", ["orders.shippingCost"], "money", "down", "Profit"),
  one("paymentFees", ["orders.paymentFees"], "money", "down", "Profit"),
  one("channelFees", ["orders.channelFees"], "money", "down", "Profit"),
  { key: "cmBeforeAds", label: label("cmBeforeAds", "Profit before ads"), fmt: "money", good: "up", group: "Profit", parts: { n: ["sales.net"], s: ["sales.shipping"], c: ["orders.cogs"], sc: ["orders.shippingCost"], pf: ["orders.paymentFees"], cf: ["orders.channelFees"] }, calc: (p) => p.n + p.s - p.c - p.sc - p.pf - p.cf },
  { key: "contribution", label: label("contribution", "Profit"), fmt: "money", good: "up", group: "Profit", parts: { n: ["sales.net"], s: ["sales.shipping"], c: ["orders.cogs"], sc: ["orders.shippingCost"], pf: ["orders.paymentFees"], cf: ["orders.channelFees"], a: SPEND }, calc: (p) => p.n + p.s - p.c - p.sc - p.pf - p.cf - p.a },
  // Marketing
  one("adSpend", SPEND, "money", "neutral", "Marketing"),
  { key: "mer", label: label("mer", "Sales per ad dollar"), fmt: "ratio", good: "up", group: "Marketing", parts: { n: ["sales.net"], a: SPEND }, calc: (p) => div(p.n, p.a) },
  { key: "ncac", label: label("ncac", "Ad cost per new customer"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, c: ["orders.newCustomers"] }, calc: (p) => div(p.a, p.c) },
  { key: "ncroas", label: label("ncroas", "New-customer ROAS"), fmt: "ratio", good: "up", group: "Marketing", parts: { r: ["sales.newNet"], a: SPEND }, calc: (p) => div(p.r, p.a) },
  one("creditedRevenue", ["credit.revenue"], "money", "up", "Marketing"),
  one("creditedOrders", ["credit.orders"], "num", "up", "Marketing"),
  { key: "roas", label: label("roas", "ROAS (our model)"), fmt: "ratio", good: "up", group: "Marketing", parts: { r: ["credit.revenue"], a: SPEND }, calc: (p) => div(p.r, p.a) },
  { key: "cpa", label: label("cpa", "Cost per order"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, o: ["credit.orders"] }, calc: (p) => div(p.a, p.o) },
  { key: "profitAfterAds", label: label("profitAfterAds", "Profit after ads"), fmt: "money", good: "up", group: "Marketing", parts: { p: ["credit.profit"], a: SPEND }, calc: (p) => p.p - p.a },
  one("impressions", ["ads.impressions"], "int", "neutral", "Marketing", "Impressions"),
  one("clicks", ["ads.clicks"], "int", "up", "Marketing"),
  { key: "ctr", label: label("ctr", "CTR"), fmt: "pct", good: "up", group: "Marketing", parts: { c: ["ads.clicks"], i: ["ads.impressions"] }, calc: (p) => div(p.c, p.i) },
  { key: "cpm", label: label("cpm", "CPM"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, i: ["ads.impressions"] }, calc: (p) => div(p.a, p.i / 1000) },
  { key: "cpc", label: label("cpc", "CPC"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, c: ["ads.clicks"] }, calc: (p) => div(p.a, p.c) },
  one("platformClaim", ["ads.platValue"], "money", "neutral", "Marketing"),
  { key: "platformRoas", label: label("platformRoas", "ROAS (platform says)"), fmt: "ratio", good: "neutral", group: "Marketing", parts: { v: ["ads.platValue"], a: SPEND }, calc: (p) => div(p.v, p.a) },
  // Website (people only: bots and the team's own visits are left out, as on the Website pages)
  one("sessions", ["web.sessions"], "int", "up", "Website", "Visits", true),
  one("visitors", ["web.visitors"], "int", "up", "Website", "Visitors", true),
  one("newVisitors", ["web.newVisitors"], "int", "up", "Website", "New visitors", true),
  one("buyers", ["web.buyers"], "int", "up", "Website", "Buyers", true),
  { key: "sessionCvr", label: label("sessionCvr", "Visits that bought"), fmt: "pct", good: "up", group: "Website", parts: { b: ["web.purchaseSessions"], s: ["web.sessions"] }, calc: (p) => div(p.b, p.s) },
  { key: "visitorToBuyer", label: label("visitorToBuyer", "Visitor to buyer"), fmt: "pct", good: "up", group: "Website", parts: { b: ["web.buyers"], v: ["web.visitors"] }, calc: (p) => div(p.b, p.v) },
  { key: "atcRate", label: label("atcRate", "Add-to-cart rate"), fmt: "pct", good: "up", group: "Website", parts: { a: ["web.atcSessions"], s: ["web.sessions"] }, calc: (p) => div(p.a, p.s) },
  { key: "checkoutRate", label: label("checkoutRate", "Checkout start rate"), fmt: "pct", good: "up", group: "Website", parts: { c: ["web.checkoutSessions"], s: ["web.sessions"] }, calc: (p) => div(p.c, p.s) },
  { key: "checkoutCompletion", label: label("checkoutCompletion", "Checkout completion"), fmt: "pct", good: "up", group: "Website", parts: { b: ["web.purchaseSessions"], c: ["web.checkoutSessions"] }, calc: (p) => div(p.b, p.c) },
  { key: "bounceRate", label: label("bounceRate", "Left after one page"), fmt: "pct", good: "down", group: "Website", parts: { b: ["web.bounces"], s: ["web.sessions"] }, calc: (p) => div(p.b, p.s) },
  { key: "pagesPerSession", label: label("pagesPerSession", "Pages per visit"), fmt: "num", good: "up", group: "Website", parts: { p: ["web.pageviews"], s: ["web.sessions"] }, calc: (p) => div(p.p, p.s) },
  { key: "avgEngagedSec", label: label("avgEngagedSec", "Avg engaged time"), fmt: "duration", good: "up", group: "Website", parts: { e: ["web.engagedMs"], s: ["web.sessions"] }, calc: (p) => div(p.e / 1000, p.s) },
];

export const METRIC = new Map(METRICS.map((m) => [m.key, m]));
export const DIM = new Map(DIMS.map((d) => [d.key, d]));
export const areaOf = (alt: string) => alt.split(".")[0] as Area;
export const atomOf = (alt: string) => alt.split(".")[1];

/**
 * For one number and the breakdowns in use, the area.atom each part reads from, or why it can't be shown.
 * `dims` are the breakdown/filter keys; `grain` is the time bucket on the bottom axis, if any.
 */
export function plan(metricKey: string, dims: string[], grain?: Grain): { ok: true; parts: Record<string, string> } | { ok: false; why: string } {
  const m = METRIC.get(metricKey);
  if (!m) return { ok: false, why: `There is no number called "${metricKey}".` };
  const parts: Record<string, string> = {};
  for (const [name, alts] of Object.entries(m.parts)) {
    const pick = alts.find((a) => {
      const area = areaOf(a);
      return dims.every((d) => DIM.get(d)?.areas.includes(area)) && (!grain || AREA_GRAINS[area].includes(grain));
    });
    if (!pick) return { ok: false, why: whyNot(m, dims, grain) };
    parts[name] = pick;
  }
  return { ok: true, parts };
}

function whyNot(m: MetricDef, dims: string[], grain?: Grain): string {
  const has = (d: string, a: string) => !!DIM.get(d)?.areas.includes(areaOf(a));
  const fits = (a: string) => dims.every((d) => has(d, a)) && (!grain || AREA_GRAINS[areaOf(a)].includes(grain));
  // The part that can't be read with these breakdowns (e.g. ad spend inside ROAS when split by product).
  const blocking = Object.values(m.parts).find((as) => !as.some(fits)) ?? Object.values(m.parts)[0];
  const bad = dims.find((d) => !blocking.some((a) => has(d, a)));
  if (!bad && grain) return `${m.label} can't be shown by ${GRAINS.find((g) => g.key === grain)?.label.toLowerCase()}: ad platforms report whole days only.`;
  const reason = MISSING[areaOf(blocking[0])];
  return `${m.label} can't be broken down by ${DIM.get(bad ?? "")?.label.toLowerCase() ?? "that"}${reason ? `: ${reason}` : ""}.`;
}

/** Which breakdowns a number allows: for greying out items in the builder. */
export function dimsFor(metricKey: string): string[] {
  return DIMS.filter((d) => plan(metricKey, [d.key]).ok).map((d) => d.key);
}
