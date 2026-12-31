// The custom reports catalog: every number a report can show and every way it can be broken down.
// Browser-safe (no database code), so the builder, the AI and the server share one list and one set of rules.
// Wording comes from lib/glossary.ts where a term exists, so a number reads the same here as on every other page.
import { GLOSSARY, isTerm } from "../glossary";

/** Where a number's raw parts are read from. Each area is one table (or join) in the database; see engine.ts. */
export type Area = "sales" | "lines" | "orders" | "ads" | "credit" | "web" | "pages" | "views" | "carts" | "searches" | "codes" | "email" | "expenses";
export type Fmt = "money" | "int" | "pct" | "ratio" | "num" | "duration";
export type Grain = "day" | "week" | "month" | "hour" | "weekday";

export const GRAINS: { key: Grain; label: string; what: string }[] = [
  { key: "day", label: "Day", what: "One point for each day, in store time (New York)." },
  { key: "week", label: "Week", what: "One point for each week, Monday to Sunday." },
  { key: "month", label: "Month", what: "One point for each calendar month." },
  { key: "hour", label: "Hour of day", what: "All the days added together by hour, to see the busiest times of day." },
  { key: "weekday", label: "Day of week", what: "All the weeks added together by weekday, to see the best days." },
];

/** `what` is the one-sentence explainer shown on hover; the AI and the MCP server read it too. */
export type DimDef = { key: string; label: string; what: string; areas: Area[]; group: string };

const STORE: Area[] = ["sales", "lines", "orders", "credit"];
/** Areas that read a website visit, so everything known about the visit works for them. */
const VISITS: Area[] = ["web", "pages", "views", "carts", "searches", "codes"];
/** Facts about the visit work for visits, and for sales through the visit each order was placed in. */
const BOTH: Area[] = [...VISITS, ...STORE];
const AD: Area[] = ["ads", "credit"];
const SALE_VISIT = "For sales, it is the visit the order was placed in.";

/** Breakdowns. A breakdown works for a number only when every area the number reads from has it. */
export const DIMS: DimDef[] = [
  // What was sold
  { key: "product", label: "Product", what: "Each product. For product page views, the product that was looked at.", areas: ["lines", "views"], group: "Products" },
  { key: "variant", label: "Product variant", what: "Each version of a product, like a size or pack.", areas: ["lines"], group: "Products" },
  { key: "sku", label: "SKU", what: "The stock code on each item sold.", areas: ["lines"], group: "Products" },
  { key: "brand", label: "Brand", what: "The vendor set on the product in Shopify.", areas: ["lines"], group: "Products" },
  { key: "promotion", label: "Promotion", what: "The codes and automatic discounts that lowered the item's price. Items with two show as both together.", areas: ["lines"], group: "Products" },
  // The order
  { key: "salesChannel", label: "Sales channel", what: "Where the order was placed: Online Store, Faire, Target+ and so on.", areas: STORE, group: "Orders" },
  { key: "discountCode", label: "Discount code", what: "The code on the order. Orders with two codes show as both together. For codes tried, the code that was typed.", areas: [...STORE, "codes"], group: "Orders" },
  { key: "usedDiscount", label: "Discount or full price", what: "Orders with any code, automatic discount or free-shipping promotion, against orders with none.", areas: STORE, group: "Orders" },
  { key: "orderValue", label: "Order value", what: "Orders grouped by how much the customer was charged in total.", areas: STORE, group: "Orders" },
  { key: "orderItems", label: "Items in the order", what: "Orders grouped by how many items they had.", areas: STORE, group: "Orders" },
  { key: "paymentMethod", label: "Payment method", what: "Who took the payment: Shopify Payments, Shop Cash, a gift card and so on.", areas: STORE, group: "Orders" },
  { key: "paymentStatus", label: "Payment status", what: "Whether the order is paid, or partly or fully refunded, as it stands now.", areas: STORE, group: "Orders" },
  { key: "shippingStatus", label: "Shipping status", what: "Whether the order has been sent out, as it stands now.", areas: STORE, group: "Orders" },
  { key: "freeShipping", label: "Free or paid shipping", what: "Orders where the customer paid for shipping, against orders where they didn't.", areas: STORE, group: "Orders" },
  { key: "orderTag", label: "Order tags", what: "The tags on the order in Shopify. Orders with several tags show them together.", areas: STORE, group: "Orders" },
  // Who and where
  { key: "customerType", label: "New or returning customer", what: "First orders against orders from people who had bought before.", areas: STORE, group: "Customers and places" },
  { key: "orderNumber", label: "Which order it was", what: "The customer's 1st, 2nd, 3rd order and so on.", areas: STORE, group: "Customers and places" },
  { key: "country", label: "Country", what: "For sales, the country the order ships to. For visits, where the visitor was.", areas: BOTH, group: "Customers and places" },
  { key: "state", label: "State", what: "For sales, the state the order ships to. For visits, where the visitor was, as far as their internet connection shows.", areas: BOTH, group: "Customers and places" },
  { key: "city", label: "City", what: "Where the visitor was, worked out from their internet connection. Close, not exact.", areas: VISITS, group: "Customers and places" },
  // Where they came from
  { key: "referrer", label: "Referrer", what: `The website or app they were on just before, like google.com or facebook.com. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  { key: "referrerPage", label: "Referring page", what: `The exact page that linked to the store. Many sites only share their name, not the page. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  { key: "trafficSource", label: "Traffic source", what: `How the visit started: an ad, email, search, social, typed in and so on. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  { key: "googleSearch", label: "Google search", what: `What they most likely typed into Google before clicking through, for ads and free results. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  { key: "utmSource", label: "Link source (utm_source)", what: `The source tag on the link they clicked, or the website when there is no tag. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  { key: "utmMedium", label: "Link medium (utm_medium)", what: `The kind of link they clicked, from its tag, like email or paid_social. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  { key: "utmCampaign", label: "Link campaign (utm_campaign)", what: `The campaign tag on the link they clicked. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  { key: "utmContent", label: "Link content (utm_content)", what: `The content tag on the link, often the ad or the button. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  { key: "utmTerm", label: "Link term (utm_term)", what: `The term tag on the link, often a keyword or an ad set. ${SALE_VISIT}`, areas: BOTH, group: "Where they came from" },
  // Ads and credit
  { key: "marketingChannel", label: "Marketing channel", what: "The channel that spent the money or gets credit for the sale: Meta Ads, Google Ads, Email and so on.", areas: AD, group: "Ads and marketing" },
  { key: "platform", label: "Ad platform", what: "Meta, Google Ads, TikTok and other places money is spent.", areas: AD, group: "Ads and marketing" },
  { key: "campaign", label: "Campaign", what: "Each ad campaign.", areas: AD, group: "Ads and marketing" },
  { key: "adset", label: "Ad set or ad group", what: "Each ad set (Meta) or ad group (Google).", areas: AD, group: "Ads and marketing" },
  { key: "ad", label: "Ad", what: "Each single ad. Google reports some campaigns without naming the ad; those show together.", areas: AD, group: "Ads and marketing" },
  { key: "adFormat", label: "Ad format", what: "The kind of ad: video, photo, link post, search or shopping.", areas: AD, group: "Ads and marketing" },
  { key: "campaignType", label: "Campaign type", what: "Google's campaign type: Search, Shopping or Performance Max. Meta doesn't share one.", areas: AD, group: "Ads and marketing" },
  { key: "adLandingPage", label: "Page the ad opens", what: "The store page an ad sends people to.", areas: AD, group: "Ads and marketing" },
  { key: "emailMessage", label: "Email or text", what: "Each campaign or flow sent. Shopify Email reports all its emails together.", areas: ["email"], group: "Ads and marketing" },
  { key: "emailType", label: "Campaign or flow", what: "One-time campaigns against automatic flows.", areas: ["email"], group: "Ads and marketing" },
  { key: "emailTool", label: "Sent with", what: "The tool that sent the message: Klaviyo or Shopify Email.", areas: ["email"], group: "Ads and marketing" },
  // The visit
  { key: "device", label: "Device", what: `Phone, computer or tablet. ${SALE_VISIT}`, areas: BOTH, group: "Website visit" },
  { key: "browser", label: "Browser", what: `Chrome, Safari, or the browser inside apps like Facebook and Instagram. ${SALE_VISIT}`, areas: BOTH, group: "Website visit" },
  { key: "os", label: "Operating system", what: `iPhone (iOS), Android, Windows, Mac and so on. ${SALE_VISIT}`, areas: BOTH, group: "Website visit" },
  { key: "landingPage", label: "Landing page", what: `The first page they saw. ${SALE_VISIT}`, areas: BOTH, group: "Website visit" },
  { key: "landingType", label: "Landing page type", what: `The kind of page they saw first: home, product, collection and so on. ${SALE_VISIT}`, areas: BOTH, group: "Website visit" },
  { key: "exitPage", label: "Last page", what: "The last page they saw before leaving.", areas: VISITS, group: "Website visit" },
  { key: "page", label: "Page seen", what: "Every page that was opened. A visit counts under each page it saw, so rows add up to more than the total.", areas: ["pages"], group: "Website visit" },
  { key: "pageType", label: "Page type seen", what: "Every kind of page that was opened. A visit counts under each kind it saw, so rows add up to more than the total.", areas: ["pages"], group: "Website visit" },
  { key: "visitorType", label: "First visit or came back", what: "People on their first ever visit, against people who had been on the store before.", areas: VISITS, group: "Website visit" },
  { key: "furthestStep", label: "How far they got", what: "The furthest step of the visit, from just looking to buying.", areas: VISITS, group: "Website visit" },
  { key: "pagesViewed", label: "Pages viewed", what: "Visits grouped by how many pages they opened.", areas: VISITS, group: "Website visit" },
  { key: "timeOnSite", label: "Time on the store", what: "Visits grouped by how long they were active.", areas: VISITS, group: "Website visit" },
  { key: "searchTerm", label: "Store search", what: "What people typed into the store's own search box.", areas: ["searches"], group: "Website visit" },
  { key: "network", label: "Internet provider", what: "The company behind the visitor's internet connection.", areas: VISITS, group: "Website visit" },
  { key: "consent", label: "Marketing consent", what: "Whether the visitor allowed marketing cookies.", areas: VISITS, group: "Website visit" },
];

const ALL_GRAINS: Grain[] = ["day", "week", "month", "hour", "weekday"], DAYS: Grain[] = ["day", "week", "month", "weekday"];
/** Grains each area can be bucketed by (ad platforms, email tools and overheads come by the day only). */
export const AREA_GRAINS: Record<Area, Grain[]> = {
  sales: ALL_GRAINS, lines: ALL_GRAINS, orders: ALL_GRAINS, credit: ALL_GRAINS, web: ALL_GRAINS, pages: ALL_GRAINS, views: ALL_GRAINS,
  carts: ALL_GRAINS, searches: ALL_GRAINS, codes: ALL_GRAINS, ads: DAYS, email: DAYS, expenses: DAYS,
};

/** What each area holds, in plain words, to say what a breakdown does work with when it doesn't fit a number. */
const HOLDS: Record<Area, string> = {
  sales: "sales", lines: "product sales", orders: "orders and their costs", credit: "credited sales", ads: "ad spend and clicks", web: "visits", pages: "page views",
  views: "product page views", carts: "cart adds", searches: "store searches", codes: "codes tried", email: "emails and texts", expenses: "overheads",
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

const pct = (key: string, a: string[], b: string[], good: MetricDef["good"], group: string, fallback = key): MetricDef =>
  ({ key, label: label(key, fallback), fmt: "pct", good, group, parts: { a, b }, calc: (p) => div(p.a, p.b) });
const NET = ["sales.net", "lines.net"], GROSS = ["sales.gross", "lines.gross"], SPEND = ["ads.spend"];
const COGS = ["orders.cogs"], COSTS = { n: ["sales.net"], s: ["sales.shipping"], c: COGS, sc: ["orders.shippingCost"], pf: ["orders.paymentFees"], cf: ["orders.channelFees"] };
const before = (p: Record<string, number>) => p.n + p.s - p.c - p.sc - p.pf - p.cf;
// A visit number reads from the pages people saw when it is broken down by page.
const SESSIONS = ["web.sessions", "pages.sessions"], BOUGHT = ["web.purchaseSessions", "pages.purchaseSessions"], CARTED = ["web.atcSessions", "pages.atcSessions"], CHECKOUT = ["web.checkoutSessions", "pages.checkoutSessions"];

/** The same ad numbers for one platform, so Meta and Google can sit side by side on one chart. */
const forPlatform = (p: "meta" | "google", group: string): MetricDef[] => {
  const at = (x: string) => [`ads.${p}_${x}`], own = [`credit.${p}_revenue`];
  return [
    one(`${p}Spend`, at("spend"), "money", "neutral", group), one(`${p}Revenue`, own, "money", "up", group),
    { key: `${p}Roas`, label: label(`${p}Roas`, ""), fmt: "ratio", good: "up", group, parts: { r: own, a: at("spend") }, calc: (x) => div(x.r, x.a) },
    one(`${p}PlatRevenue`, at("platValue"), "money", "neutral", group),
    { key: `${p}PlatRoas`, label: label(`${p}PlatRoas`, ""), fmt: "ratio", good: "neutral", group, parts: { r: at("platValue"), a: at("spend") }, calc: (x) => div(x.r, x.a) },
    one(`${p}PlatPurchases`, at("platPurchases"), "num", "neutral", group),
    one(`${p}Impressions`, at("impressions"), "int", "neutral", group), one(`${p}Clicks`, at("clicks"), "int", "up", group),
    pct(`${p}Ctr`, at("clicks"), at("impressions"), "up", group),
    { key: `${p}Cpm`, label: label(`${p}Cpm`, ""), fmt: "money", good: "down", group, parts: { a: at("spend"), i: at("impressions") }, calc: (x) => div(x.a, x.i / 1000) },
    { key: `${p}Cpc`, label: label(`${p}Cpc`, ""), fmt: "money", good: "down", group, parts: { a: at("spend"), c: at("clicks") }, calc: (x) => div(x.a, x.c) },
  ];
};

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
  one("newCustomers", ["orders.newCustomers", "lines.newCustomers"], "int", "up", "Store", "New customers", true),
  one("returningCustomers", ["orders.returningCustomers", "lines.returningCustomers"], "int", "up", "Store", "Returning customers", true),
  one("customersOrdered", ["orders.customers", "lines.customers"], "int", "up", "Store", "Customers who ordered", true),
  pct("returningRate", ["orders.returningCustomers", "lines.returningCustomers"], ["orders.customers", "lines.customers"], "up", "Store"),
  pct("discountRate", ["sales.discounts", "lines.discounts"], GROSS, "down", "Store"),
  one("discountedOrders", ["sales.discountedOrders"], "int", "neutral", "Store"),
  pct("discountedShare", ["sales.discountedOrders"], ["sales.orders"], "neutral", "Store"),
  one("refundedOrders", ["sales.refundedOrders"], "int", "down", "Store", "Refunded orders", true),
  one("cancelledOrders", ["orders.cancelled"], "int", "down", "Store"),
  one("giftCardsSold", ["sales.giftCards"], "money", "neutral", "Store"),
  // Profit
  one("cogs", ["orders.cogs", "lines.cogs"], "money", "down", "Profit"),
  { key: "grossProfit", label: label("grossProfit", "Gross profit"), fmt: "money", good: "up", group: "Profit", parts: { n: ["sales.net"], s: ["sales.shipping"], c: ["orders.cogs"] }, calc: (p) => p.n + p.s - p.c },
  { key: "grossMargin", label: label("grossMargin", "Gross margin"), fmt: "pct", good: "up", group: "Profit", parts: { n: ["sales.net"], s: ["sales.shipping"], c: ["orders.cogs"] }, calc: (p) => div(p.n + p.s - p.c, p.n + p.s) },
  { key: "productProfit", label: label("productProfit", "Product profit"), fmt: "money", good: "up", group: "Profit", parts: { n: ["lines.net"], c: ["lines.cogs"] }, calc: (p) => p.n - p.c },
  { key: "productMargin", label: label("productMargin", "Product margin"), fmt: "pct", good: "up", group: "Profit", parts: { n: ["lines.net"], c: ["lines.cogs"] }, calc: (p) => div(p.n - p.c, p.n) },
  one("shippingCost", ["orders.shippingCost"], "money", "down", "Profit"),
  one("paymentFees", ["orders.paymentFees"], "money", "down", "Profit"),
  one("channelFees", ["orders.channelFees"], "money", "down", "Profit"),
  { key: "cmBeforeAds", label: label("cmBeforeAds", "Profit before ads"), fmt: "money", good: "up", group: "Profit", parts: { n: ["sales.net"], s: ["sales.shipping"], c: ["orders.cogs"], sc: ["orders.shippingCost"], pf: ["orders.paymentFees"], cf: ["orders.channelFees"] }, calc: (p) => p.n + p.s - p.c - p.sc - p.pf - p.cf },
  { key: "contribution", label: label("contribution", "Profit"), fmt: "money", good: "up", group: "Profit", parts: { n: ["sales.net"], s: ["sales.shipping"], c: ["orders.cogs"], sc: ["orders.shippingCost"], pf: ["orders.paymentFees"], cf: ["orders.channelFees"], a: SPEND }, calc: (p) => p.n + p.s - p.c - p.sc - p.pf - p.cf - p.a },
  { key: "contributionMargin", label: label("contributionMargin", "Profit margin"), fmt: "pct", good: "up", group: "Profit", parts: { ...COSTS, a: SPEND }, calc: (p) => div(before(p) - p.a, p.n) },
  { key: "sellingFees", label: label("sellingFees", "Fees"), fmt: "money", good: "down", group: "Profit", parts: { pf: ["orders.paymentFees"], cf: ["orders.channelFees"] }, calc: (p) => p.pf + p.cf },
  one("expenses", ["expenses.total"], "money", "down", "Profit"),
  { key: "netProfit", label: label("netProfit", "Net profit"), fmt: "money", good: "up", group: "Profit", parts: { ...COSTS, a: SPEND, x: ["expenses.total"] }, calc: (p) => before(p) - p.a - p.x },
  { key: "netMargin", label: label("netMargin", "Net margin"), fmt: "pct", good: "up", group: "Profit", parts: { ...COSTS, a: SPEND, x: ["expenses.total"] }, calc: (p) => div(before(p) - p.a - p.x, p.n) },
  { key: "profitPerOrder", label: label("profitPerOrder", "Net profit per order"), fmt: "money", good: "up", group: "Profit", parts: { ...COSTS, a: SPEND, x: ["expenses.total"], o: ["sales.orders"] }, calc: (p) => div(before(p) - p.a - p.x, p.o) },
  { key: "costCoverage", label: label("costCoverage", "Product cost coverage"), fmt: "pct", good: "up", group: "Profit", parts: { u: ["orders.uncostedSales"], n: ["sales.net"] }, calc: (p) => (p.n ? 1 - p.u / p.n : null) },
  // Marketing
  one("adSpend", SPEND, "money", "neutral", "Marketing"),
  { key: "mer", label: label("mer", "Blended ROAS"), fmt: "ratio", good: "up", group: "Marketing", parts: { n: ["sales.net"], a: SPEND }, calc: (p) => div(p.n, p.a) },
  { key: "ncac", label: label("ncac", "Ad cost per new customer"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, c: ["orders.newCustomers"] }, calc: (p) => div(p.a, p.c) },
  { key: "ncroas", label: label("ncroas", "New-customer ROAS"), fmt: "ratio", good: "up", group: "Marketing", parts: { r: ["sales.newNet"], a: SPEND }, calc: (p) => div(p.r, p.a) },
  { key: "cac", label: label("cac", "Ad cost per customer"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, c: ["orders.customers"] }, calc: (p) => div(p.a, p.c) },
  { key: "poas", label: label("poas", "Profit per ad dollar"), fmt: "ratio", good: "up", group: "Marketing", parts: { ...COSTS, a: SPEND }, calc: (p) => div(before(p), p.a) },
  { key: "breakEvenRoas", label: label("breakEvenRoas", "Break-even ROAS"), fmt: "ratio", good: "down", group: "Marketing", parts: COSTS, calc: (p) => (before(p) > 0 ? div(p.n, before(p)) : null) },
  one("creditedRevenue", ["credit.revenue"], "money", "up", "Marketing"),
  one("creditedOrders", ["credit.orders"], "num", "up", "Marketing"),
  { key: "roas", label: label("roas", "ROAS (our model)"), fmt: "ratio", good: "up", group: "Marketing", parts: { r: ["credit.revenue"], a: SPEND }, calc: (p) => div(p.r, p.a) },
  { key: "cpa", label: label("cpa", "Cost per order"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, o: ["credit.orders"] }, calc: (p) => div(p.a, p.o) },
  { key: "profitAfterAds", label: label("profitAfterAds", "Profit after ads"), fmt: "money", good: "up", group: "Marketing", parts: { p: ["credit.profit"], a: SPEND }, calc: (p) => p.p - p.a },
  one("creditedProfit", ["credit.profit"], "money", "up", "Marketing"),
  { ...one("newOrdersCredited", ["credit.newOrders"], "num", "up", "Marketing"), label: "New customers (credited)" },
  { key: "ncRoas", label: "New-customer ROAS (credited)", fmt: "ratio", good: "up", group: "Marketing", parts: { r: ["credit.newRevenue"], a: SPEND }, calc: (p) => div(p.r, p.a) },
  { key: "ncCpa", label: label("ncCpa", "Cost per new customer"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, o: ["credit.newOrders"] }, calc: (p) => div(p.a, p.o) },
  one("impressions", ["ads.impressions"], "int", "neutral", "Marketing", "Impressions"),
  one("clicks", ["ads.clicks"], "int", "up", "Marketing"),
  { key: "ctr", label: label("ctr", "CTR"), fmt: "pct", good: "up", group: "Marketing", parts: { c: ["ads.clicks"], i: ["ads.impressions"] }, calc: (p) => div(p.c, p.i) },
  { key: "cpm", label: label("cpm", "CPM"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, i: ["ads.impressions"] }, calc: (p) => div(p.a, p.i / 1000) },
  { key: "cpc", label: label("cpc", "CPC"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, c: ["ads.clicks"] }, calc: (p) => div(p.a, p.c) },
  one("platformClaim", ["ads.platValue"], "money", "neutral", "Marketing"),
  { key: "platformRoas", label: label("platformRoas", "ROAS (platform says)"), fmt: "ratio", good: "neutral", group: "Marketing", parts: { v: ["ads.platValue"], a: SPEND }, calc: (p) => div(p.v, p.a) },
  one("platformPurchases", ["ads.platPurchases"], "num", "neutral", "Marketing"),
  { key: "platformCpa", label: label("platformCpa", "Cost per purchase"), fmt: "money", good: "down", group: "Marketing", parts: { a: SPEND, o: ["ads.platPurchases"] }, calc: (p) => div(p.a, p.o) },
  { key: "overClaim", label: label("overClaim", "Over-claim"), fmt: "ratio", good: "down", group: "Marketing", parts: { v: ["ads.platValue"], r: ["credit.adRevenue"] }, calc: (p) => div(p.v, p.r) },
  one("videoViews", ["ads.video3s"], "int", "up", "Marketing"),
  pct("hookRate", ["ads.video3s"], ["ads.videoImpressions"], "up", "Marketing"),
  pct("watchedToEnd", ["ads.videoP100"], ["ads.video3s"], "up", "Marketing"),
  ...forPlatform("meta", "Meta Ads"), ...forPlatform("google", "Google Ads"),
  // Email and texts
  one("emailRecipients", ["email.emailSent"], "int", "neutral", "Email and texts"),
  one("emailOpens", ["email.emailOpens"], "int", "up", "Email and texts"),
  one("emailClicks", ["email.emailClicks"], "int", "up", "Email and texts"),
  one("emailUnsubscribes", ["email.emailUnsubs"], "int", "down", "Email and texts"),
  one("emailRevenue", ["email.emailRevenue"], "money", "neutral", "Email and texts"),
  one("emailOrders", ["email.emailOrders"], "num", "neutral", "Email and texts"),
  one("smsRecipients", ["email.smsSent"], "int", "neutral", "Email and texts"),
  one("smsClicks", ["email.smsClicks"], "int", "up", "Email and texts"),
  one("smsRevenue", ["email.smsRevenue"], "money", "neutral", "Email and texts"),
  one("smsOrders", ["email.smsOrders"], "num", "neutral", "Email and texts"),
  // Website (people only: bots and the team's own visits are left out, as on the Website pages)
  one("sessions", SESSIONS, "int", "up", "Website", "Visits", true),
  one("visitors", ["web.visitors", "pages.visitors"], "int", "up", "Website", "Visitors", true),
  one("newVisitors", ["web.newVisitors"], "int", "up", "Website", "New visitors", true),
  one("buyers", ["web.buyers", "pages.buyers"], "int", "up", "Website", "Buyers", true),
  { key: "sessionCvr", label: label("sessionCvr", "Visits that bought"), fmt: "pct", good: "up", group: "Website", parts: { b: BOUGHT, s: SESSIONS }, calc: (p) => div(p.b, p.s) },
  { key: "visitorToBuyer", label: label("visitorToBuyer", "Visitor to buyer"), fmt: "pct", good: "up", group: "Website", parts: { b: ["web.buyers", "pages.buyers"], v: ["web.visitors", "pages.visitors"] }, calc: (p) => div(p.b, p.v) },
  { key: "atcRate", label: label("atcRate", "Add-to-cart rate"), fmt: "pct", good: "up", group: "Website", parts: { a: CARTED, s: SESSIONS }, calc: (p) => div(p.a, p.s) },
  { key: "checkoutRate", label: label("checkoutRate", "Checkout start rate"), fmt: "pct", good: "up", group: "Website", parts: { c: CHECKOUT, s: SESSIONS }, calc: (p) => div(p.c, p.s) },
  { key: "checkoutCompletion", label: label("checkoutCompletion", "Checkout completion"), fmt: "pct", good: "up", group: "Website", parts: { b: BOUGHT, c: CHECKOUT }, calc: (p) => div(p.b, p.c) },
  { key: "bounceRate", label: label("bounceRate", "Left after one page"), fmt: "pct", good: "down", group: "Website", parts: { b: ["web.bounces"], s: SESSIONS }, calc: (p) => div(p.b, p.s) },
  { key: "pagesPerSession", label: label("pagesPerSession", "Pages per visit"), fmt: "num", good: "up", group: "Website", parts: { p: ["web.pageviews"], s: SESSIONS }, calc: (p) => div(p.p, p.s) },
  { key: "avgEngagedSec", label: label("avgEngagedSec", "Avg engaged time"), fmt: "duration", good: "up", group: "Website", parts: { e: ["web.engagedMs"], s: SESSIONS }, calc: (p) => div(p.e / 1000, p.s) },
  one("pageviews", ["web.pageviews", "pages.views"], "int", "up", "Website"),
  one("purchaseSessions", BOUGHT, "int", "up", "Website", "Visits with a purchase", true),
  one("atcSessions", CARTED, "int", "up", "Website", "Visits with an add to cart", true),
  one("checkoutSessions", CHECKOUT, "int", "up", "Website", "Visits that started checkout", true),
  one("bounces", ["web.bounces"], "int", "down", "Website"),
  one("websiteSales", ["web.revenue"], "money", "up", "Website"),
  { key: "salesPerVisit", label: label("salesPerVisit", "Sales per visit"), fmt: "money", good: "up", group: "Website", parts: { r: ["web.revenue"], s: ["web.sessions"] }, calc: (p) => div(p.r, p.s) },
  { key: "cartAbandonment", label: label("cartAbandonment", "Carts left behind"), fmt: "pct", good: "down", group: "Website", parts: { c: CARTED, b: ["web.cartBought", "pages.cartBought"] }, calc: (p) => (p.c ? 1 - p.b / p.c : null) },
  one("productViewVisits", ["views.sessions"], "int", "up", "Website", "Visits that viewed a product", true),
  one("productViewCount", ["views.views"], "int", "up", "Website"),
  one("cartAdds", ["carts.adds"], "int", "up", "Website"),
  one("cartRemovals", ["carts.removals"], "int", "down", "Website"),
  one("storeSearches", ["searches.searches"], "int", "neutral", "Website"),
  one("emptySearches", ["searches.empty"], "int", "down", "Website"),
  one("codesTried", ["codes.tried"], "int", "neutral", "Website"),
  pct("siteRage", ["web.rageSessions"], ["web.sessions"], "down", "Website"),
  pct("siteDead", ["web.deadSessions"], ["web.sessions"], "down", "Website"),
  pct("siteErrors", ["web.errorSessions"], ["web.sessions"], "down", "Website"),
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
  if (!bad && grain) return `${m.label} can't be shown by ${GRAINS.find((g) => g.key === grain)?.label.toLowerCase()}: those numbers only come by the whole day.`;
  const d = DIM.get(bad ?? "");
  if (!d) return `${m.label} can't be broken down by all of these at once.`;
  const holds = [...new Set(d.areas.map((a) => HOLDS[a]))];
  return `${m.label} can't be broken down by ${d.label.toLowerCase()}, which only works for ${holds.length > 1 ? `${holds.slice(0, -1).join(", ")} and ${holds.at(-1)}` : holds[0]}.`;
}

/** Which breakdowns a number allows: for greying out items in the builder. */
export function dimsFor(metricKey: string): string[] {
  return DIMS.filter((d) => plan(metricKey, [d.key]).ok).map((d) => d.key);
}

/** The one-sentence explainer of a number or breakdown, for the hover card in the builder, the AI and the MCP server. */
export const whatIs = (key: string): string => DIM.get(key)?.what ?? GRAINS.find((g) => g.key === key)?.what ?? (isTerm(key) ? GLOSSARY[key].what : "");
/** Numbers that depend on the credit model and lookback. */
export const isCredited = (key: string) => Object.values(METRIC.get(key)?.parts ?? {}).flat().some((a) => a.startsWith("credit."));
