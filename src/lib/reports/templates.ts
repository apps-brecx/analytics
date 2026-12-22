// Ready-made reports to start from. Every number and breakdown is from the catalog, so a template always works.
import { emptyQuery, type Block, type ChartSpec, type ChartType, type Filter } from "./blocks";

let n = 0;
const id = () => `t${Date.now().toString(36)}${(n++).toString(36)}`;
type Opt = { x?: string | null; split?: string | null; chart?: ChartType; filters?: Filter[]; topN?: number; combined?: boolean; compare?: boolean; sortAsc?: boolean };
const S = (title: string, metrics: string[], o: Opt = {}): ChartSpec => ({
  title, q: { ...emptyQuery(), metrics, x: o.x === undefined ? "day" : o.x, split: o.split ?? null, filters: o.filters ?? [], topN: o.topN ?? 10, combined: o.combined ?? false },
  chart: o.chart ?? "line", compare: o.compare ?? true, totals: true, ...(o.sortAsc ? { sortAsc: true } : {}),
});
const C = (w: number, spec: ChartSpec): Block => ({ id: id(), kind: "chart", w, spec });
const T = (w: number, text: string): Block => ({ id: id(), kind: "text", w, text });
const tile = (k: string, t: string) => C(3, S(t, [k], { chart: "number", x: null }));

export const TEMPLATES: { key: string; name: string; desc: string; blocks: () => Block[] }[] = [
  { key: "weekly", name: "Weekly sales review", desc: "Sales, profit, top products, ads and website on one page", blocks: () => [
    tile("netSales", "Net sales"), tile("orders", "Orders"), tile("aov", "Average order"), tile("contribution", "Profit"),
    C(8, S("Net sales by sales channel", ["netSales"], { split: "salesChannel", topN: 4, chart: "stacked" })),
    C(4, S("Top products", ["netSales", "units"], { x: "product", topN: 8, chart: "table", compare: false })),
    C(6, S("Ad spend and sales per ad dollar", ["adSpend", "mer"], { chart: "combo" })),
    C(6, S("Visits and visits that bought", ["sessions", "sessionCvr"], { chart: "combo" })),
    T(12, "Notes for the week."),
  ] },
  { key: "products", name: "Product performance", desc: "Best and worst sellers, units and returns over time", blocks: () => [
    C(12, S("Net sales by product", ["netSales"], { x: "product", topN: 12, chart: "bars" })),
    C(7, S("Units sold, top 5 products", ["units"], { split: "product", topN: 5 })),
    C(5, S("Products: sales, units, returns", ["netSales", "units", "orders", "returns"], { x: "product", chart: "table", topN: 15 })),
  ] },
  { key: "ads", name: "Ad spend and return", desc: "Spend, credited sales and ROAS by platform and campaign", blocks: () => [
    tile("adSpend", "Ad spend"), tile("creditedRevenue", "Sales credited"), tile("roas", "ROAS (our model)"), tile("mer", "Sales per ad dollar"),
    C(8, S("Spend and ROAS by day", ["adSpend", "roas"], { chart: "combo" })),
    C(4, S("Spend by platform", ["adSpend"], { x: null, split: "platform", chart: "pie", compare: false })),
    C(12, S("Campaigns", ["adSpend", "creditedRevenue", "roas", "cpa", "platformRoas"], { x: "campaign", chart: "table", topN: 30 })),
  ] },
  { key: "website", name: "Website conversion", desc: "Visits, add to cart and buying by source and device", blocks: () => [
    tile("sessions", "Visits"), tile("sessionCvr", "Visits that bought"), tile("atcRate", "Add-to-cart rate"), tile("bounceRate", "Left after one page"),
    C(6, S("Visits that bought, by device", ["sessionCvr"], { split: "device" })),
    C(6, S("Visits by landing page", ["sessions"], { x: "landingPage", chart: "bars", topN: 10 })),
    C(12, S("Traffic sources", ["sessions", "buyers", "sessionCvr", "atcRate"], { x: "trafficSource", chart: "table", topN: 20 })),
  ] },
  { key: "customers", name: "New vs returning customers", desc: "Who buys, where new customers came from, what they spend", blocks: () => [
    C(6, S("New and returning customers", ["newCustomers", "returningCustomers"], { x: "week", chart: "bars" })),
    C(6, S("Net sales, new vs returning", ["netSales"], { x: "week", split: "customerType", chart: "stacked" })),
    C(12, S("Where new customers' orders came from", ["creditedOrders", "creditedRevenue"], { x: "marketingChannel", chart: "table", filters: [{ dim: "customerType", values: ["new"], labels: ["New customers"] }] })),
  ] },
  { key: "profit", name: "Profit", desc: "Gross profit, costs and profit after ads", blocks: () => [
    tile("grossProfit", "Gross profit"), tile("grossMargin", "Gross margin"), tile("contribution", "Profit"), tile("cogs", "Product cost"),
    C(12, S("Gross profit and profit by week", ["grossProfit", "contribution"], { x: "week", chart: "bars" })),
    C(12, S("Costs by week", ["cogs", "shippingCost", "paymentFees", "channelFees", "adSpend"], { x: "week", chart: "stacked" })),
  ] },
];
