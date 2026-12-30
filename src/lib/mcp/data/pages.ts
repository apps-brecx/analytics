// The data behind every dashboard page, one tool each. A tool calls the function its page calls, so the two can't
// disagree. The numbers with a name of their own (one per metric, model, channel) are in metrics.ts.
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { verdict } from "../../ad-verdict";
import { SEGMENTS as AUDIENCES } from "../../adsignals/segments";
import { afterBuy } from "../../after-buy";
import { ALL_MODELS } from "../../attribution";
import { creatives } from "../../creative";
import { cohorts, customerSummary, ltvCurve, rfm, RFM_SEGMENTS } from "../../customers";
import { prisma } from "../../db";
import { discountReport } from "../../discounts";
import { FUNNEL } from "../../events";
import { dailyConversion, findLeaks, friction, funnel, HOPS, landingPages, productFunnel, searches, SEGMENTS, visitorsVsBuyers, type FunnelRow, type Segment } from "../../funnel";
import { adsSection, RANKS } from "../../home-ads";
import { homeSeries } from "../../home-data";
import { invoiceMonths } from "../../integrations/fbmInvoices";
import { orderPaths, summarizePaths, timeline } from "../../journeys";
import { identityLift } from "../../lift/identity";
import { orderLift, summarize } from "../../lift/orders";
import { getLift } from "../../lift/platforms";
import { LIST_KINDS, listCompare, listTable, openList, visibleLists } from "../../lists";
import { LTV_COHORTS, LTV_DIMS, LTV_WINDOWS, ltvBySource, type LtvCohort, type LtvDim, type LtvWindow } from "../../ltv";
import { breakdown, filterOrders, NO_FILTER, promoOptions, totals as orderTotals, type BreakdownDim } from "../../order-list";
import { ordersForPage } from "../../orders-page";
import { breakEvenPrice, perUnit, simulate, sumEcon } from "../../product-math";
import { productCustomers, productEconomics, productMix, productTopCustomers, productTrend } from "../../product-insights";
import { orderFacts } from "../../product-orders";
import { boughtTogether, firstProducts, productTable } from "../../products";
import { profitByMonth, profitBySalesChannel, profitReport } from "../../profit";
import { adDetail, customerDetail, orderDetail, orderProfit, productDetail, type ProductKey } from "../../records";
import { dueToReorder, reorderStats } from "../../reorder";
import { toEngine } from "../../reports/blocks";
import { runReport } from "../../reports/engine";
import { blocksOf, roleOf } from "../../reports/store";
import { search } from "../../search";
import { getAnalysis, visitDossier } from "../../site/analysis";
import { outcomeLabel } from "../../site/common";
import { FLAGS } from "../../site/flags";
import { includedChannels, liveData } from "../../site/live";
import { pageDetail, pagesList } from "../../site/pages";
import { checkoutSteps, errorGroups, exitPages, FIXED, frictionDaily, frictionGroups, FUNNEL_STAGES, heatData, heatPages, lastPagesAtStage, overview, pageFlow, RANGES, recFilters, sessionList, speed, visitorDetail } from "../../site/queries";
import { visitorBoard, visitorFilters, visitorPeople } from "../../site/visitors";
import { cached } from "../../timed";
import { trackingStats } from "../../tracking-stats";
import { utcBounds } from "../../tz";
import { openAnomalies, weekLeaks, worthALook } from "../../worth";
import { channels, chans, compare, compareOf, dates, device, div, limit, lookback, rangeOf, tool, without, type Ctx, type DataTool } from "./kit";

const model = z.enum(ALL_MODELS).optional().describe("Attribution model, default house");
const credit = { model, window: lookback };
const creditOf = (i: { model?: (typeof ALL_MODELS)[number]; window?: number }) => ({ model: i.model ?? "house", window: i.window ?? 30 });
const offset = z.number().int().min(0).max(100_000).optional().describe("Rows to skip, for the next page");
const enumOf = <K extends string>(o: Record<K, unknown>) => z.enum(Object.keys(o) as [K, ...K[]]);

/** These dates and the comparison dates, read the same way. */
async function both<T>(i: { from: string; to: string; compare?: string }, read: (r: { from: string; to: string }) => Promise<T>) {
  const r = rangeOf(i), c = compareOf(r, i.compare);
  const [now, before] = await Promise.all([read(r), c ? read(c) : null]);
  return { range: r, now, compareRange: c, before };
}

const steps = (r: FunnelRow) => ({ key: r.key, revenue: r.revenue, visits: Object.fromEntries(FUNNEL.map((s, n) => [s.label, r.steps[n]])) });

// ---------------------------------------------------------------- orders and profit

const chCond = (ch: string[]) => (ch.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(ch)})` : Prisma.sql`AND false`);
const placed = (i: { from: string; to: string; channels?: string[] }, ctx: Ctx) => {
  const b = utcBounds(rangeOf(i));
  return Prisma.sql`NOT o.test AND o."cancelledAt" IS NULL AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} ${chCond(chans(i, ctx))}`;
};
const ORDER_SPLITS: Record<BreakdownDim, string> = { source: "marketing channel", items: "items in the order", nth: "the customer's nth order", value: "order value", time: "hour", product: "product" };

const STORE: DataTool[] = [
  tool("list_orders", "Orders", "Orders placed in these dates, newest first, with products, discounts, customer, which order it is for them, marketing channel and money. Can be narrowed to a product or a promotion.", {
    ...dates, channels, ...credit, limit, offset, product: z.string().optional().describe("Product id or part of its name"), promotion: z.string().optional().describe("Exact code or discount name"), customers: z.enum(["all", "new", "returning"]).optional(),
  }, async (i, ctx) => {
    const c = creditOf(i), { rows, capped } = await ordersForPage(rangeOf(i), chans(i, ctx), c.model, c.window, true);
    const p = i.product?.toLowerCase();
    const hit = filterOrders(rows, { ...NO_FILTER, promos: i.promotion ? [i.promotion] : [] })
      .filter((o) => (!p || o.lines.some((l) => l.productId === i.product || l.title.toLowerCase().includes(p))) && (!i.customers || i.customers === "all" || o.isNew === (i.customers === "new")));
    return { totals: orderTotals(hit), ...(capped ? { note: "Only the newest 5,000 orders of these dates were read. Use fewer days for the rest." } : {}), orders: hit.slice(i.offset ?? 0) };
  }),
  tool("orders_breakdown", "Orders split up", `Orders in these dates split by ${Object.values(ORDER_SPLITS).join(", ")}.`, { ...dates, channels, ...credit, by: enumOf(ORDER_SPLITS), limit }, async (i, ctx) => {
    const c = creditOf(i), { rows, capped } = await ordersForPage(rangeOf(i), chans(i, ctx), c.model, c.window, false);
    return { by: i.by, capped, ...breakdown(rows, NO_FILTER, i.by) };
  }),
  tool("order_promotions", "Promotions used on orders", "Every discount code, automatic discount, sale price and free shipping offer used in these dates, with how many orders used it.", { ...dates, channels, limit }, async (i, ctx) => {
    const { rows, codes, capped } = await ordersForPage(rangeOf(i), chans(i, ctx), "house", 30, false);
    return { capped, promotions: promoOptions(rows, new Set(codes)) };
  }),
  tool("get_order", "One order, everything about it", "One order by number (#1234) or id: products, money, costs, profit, shipping labels, refunds, attribution credit, survey answer and the visits before it.", { order: z.string().min(1).describe("Order number or Shopify id"), ...credit }, async (i) => {
    const q = i.order.trim(), c = creditOf(i);
    const hit = await prisma.order.findFirst({ where: { OR: [{ id: q }, { name: q }, { name: `#${q.replace(/^#/, "")}` }] }, select: { id: true } });
    const d = hit && await orderDetail(hit.id, c.model, c.window);
    if (!d) throw new Error(`No order "${q}".`);
    return { order: d.order, profitBeforeAds: orderProfit(d.order), labels: d.labels, survey: d.survey, customer: d.customer, credits: d.credits, otherOrders: d.siblings, visitsBefore: d.journey.sessions };
  }),
  tool("profit_report", "Profit and loss", "The Profit page: from gross sales to net profit, step by step, with ad spend by platform and every expense.", { ...dates, channels, compare }, (i, ctx) => both(i, (r) => profitReport(r, chans(i, ctx)))),
  tool("profit_by_month", "Profit by month", "Sales, costs, ads, expenses and profit for each month up to a day.", { until: dates.to, months: z.number().int().min(1).max(36).optional().describe("Default 12"), channels }, (i, ctx) => profitByMonth(i.until, chans(i, ctx), i.months ?? 12)),
  tool("profit_by_sales_channel", "Profit by sales channel", "Sales, costs, fees and profit before ads for each place we sell: Online Store, Faire, Shop, Target and so on.", { ...dates, channels, compare }, (i, ctx) => both(i, (r) => profitBySalesChannel(r, chans(i, ctx)))),
  tool("discounts_report", "Discounts", "Each promotion's orders, sales and money given away, and orders with and without a discount for new and returning customers.", { ...dates, channels, compare, limit }, (i, ctx) => both(i, (r) => discountReport(r, chans(i, ctx)))),
  tool("daily_numbers", "Every number by day", "Every number Summary can chart, for each day (or each hour when it is one day): sales, costs, profit, ads, website, email.", { ...dates, channels, metrics: z.array(z.string()).optional().describe("Only these keys, e.g. netSales") }, async (i, ctx) => {
    const d = await homeSeries(rangeOf(i), chans(i, ctx));
    const keys = Object.keys(d.series).filter((k) => !i.metrics?.length || i.metrics.includes(k));
    return { by: d.by, columns: ["day", ...keys], rows: d.days.map((day, n) => Object.fromEntries([["day", day], ...keys.map((k) => [k, d.series[k][n]])])) };
  }),
  tool("costs_by_sku", "Product costs by SKU", "Units, sales, product cost and margin for each SKU sold, and which ones have no cost.", { ...dates, channels, limit }, async (i, ctx) => {
    const rows = await prisma.$queryRaw<{ sku: string | null; title: string; units: number; sales: number; cost: number | null; withoutCost: number }[]>`
      SELECT l.sku, MIN(l.title) title, SUM(l.quantity)::int units, SUM(l.price * l.quantity - l.discount)::float8 sales,
             SUM(l."unitCost" * COALESCE(l."costQuantity", l.quantity))::float8 cost, COUNT(*) FILTER (WHERE l."unitCost" IS NULL AND l.price > 0)::int "withoutCost"
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${placed(i, ctx)} GROUP BY l.sku ORDER BY 4 DESC NULLS LAST`;
    return { missingACost: rows.filter((r) => r.withoutCost).map((r) => r.sku ?? r.title), skus: rows.map((r) => ({ ...r, margin: r.cost == null ? null : div(r.sales - r.cost, r.sales) })) };
  }),
  tool("shipping_and_fees", "Shipping costs and marketplace fees", "What shipping cost and where each figure comes from, marketplace commission and payment fees by sales channel, and carrier invoices by month against what orders carry.", { ...dates, channels }, async (i, ctx) => {
    const [shipping, fees, invoices] = await Promise.all([
      prisma.$queryRaw`SELECT o."shippingSource" source, COUNT(*)::int orders, COALESCE(SUM(o."shippingCost"), 0)::float8 cost, COALESCE(SUM(o."shippingCharged"), 0)::float8 charged FROM "Order" o WHERE ${placed(i, ctx)} GROUP BY 1 ORDER BY 2 DESC`,
      prisma.$queryRaw`SELECT o."channelKey" channel, o."channelFeesSource" source, COUNT(*)::int orders, COALESCE(SUM(o."netSales" + o."shippingCharged"), 0)::float8 sales, COALESCE(SUM(o."channelFees"), 0)::float8 "marketplaceFees", COALESCE(SUM(o."paymentFees"), 0)::float8 "paymentFees" FROM "Order" o WHERE ${placed(i, ctx)} GROUP BY 1, 2 ORDER BY 4 DESC`,
      invoiceMonths(),
    ]);
    return { shipping, fees, invoicesByMonth: invoices };
  }),
];

// ---------------------------------------------------------------- products

const PRODUCT = { product: z.string().min(1).describe("Product id, SKU or name") };
/** A product by its id, SKU or name (the best seller when several match). */
async function find(q: string): Promise<{ key: ProductKey; title: string }> {
  const t = q.trim();
  const p = await prisma.product.findUnique({ where: { id: t } }) ?? (await prisma.variant.findFirst({ where: { sku: { equals: t, mode: "insensitive" } }, include: { product: true } }))?.product;
  if (p) return { key: { productId: p.id }, title: p.title };
  const [l] = await prisma.$queryRaw<{ productId: string | null; title: string }[]>`
    SELECT l."productId", MAX(l.title) title FROM "OrderLine" l WHERE l.title ILIKE ${`%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}
     GROUP BY l."productId", CASE WHEN l."productId" IS NULL THEN l.title END ORDER BY bool_or(lower(l.title) = lower(${t})) DESC, COUNT(*) DESC LIMIT 1`;
  if (l) return { key: l.productId ? { productId: l.productId } : { title: l.title }, title: l.title };
  const own = await prisma.product.findFirst({ where: { title: { contains: t, mode: "insensitive" } } });
  if (own) return { key: { productId: own.id }, title: own.title };
  throw new Error(`No product "${q}". list_products names them.`);
}

const PRODUCTS: DataTool[] = [
  tool("list_products", "Products", "Every product sold: orders, units, sales, cost, page views, adds to cart, buyers and repeat buyers.", { ...dates, channels, compare, limit }, (i, ctx) => both(i, (r) => productTable(r, chans(i, ctx)))),
  tool("get_product", "One product", "One product: sales by day, SKU and channel, stock and price per variant, cost history, what it is bought with, page views and latest orders.", { ...PRODUCT, ...dates, channels, limit }, async (i, ctx) => productDetail((await find(i.product)).key, rangeOf(i), chans(i, ctx))),
  tool("product_profit", "Profit per unit of a product", "What one unit earns after product cost, shipping, fees and ads, in total and per sales channel and SKU, the break-even price, and what a price change would do.", { ...PRODUCT, ...dates, channels, ...credit, price_change: z.number().min(-0.9).max(5).optional().describe("Try a price change: -0.1 = 10% cheaper") }, async (i, ctx) => {
    const p = await find(i.product), c = creditOf(i), ch = chans(i, ctx), e = await productEconomics(p.key, rangeOf(i), c.model, c.window);
    const rows = e.rows.filter((r) => ch.includes(r.channelKey)), all = perUnit(sumEcon(rows));
    const by = (key: (r: (typeof rows)[number]) => string) => [...new Set(rows.map(key))].map((k) => ({ key: k, perUnit: perUnit(sumEcon(rows.filter((r) => key(r) === k))) })).sort((a, b) => b.perUnit.units - a.perUnit.units);
    return { product: p.title, perUnit: all, breakEvenPrice: breakEvenPrice(all), breakEvenPriceBeforeAds: breakEvenPrice(all, false), bySalesChannel: by((r) => r.channelName), bySku: by((r) => r.sku ?? "(none)"), adChannels: e.adChannels, ...(i.price_change != null ? { ifPriceChanged: simulate(all, i.price_change) } : {}) };
  }),
  tool("product_customers", "Who buys a product", "Repeat rate over time, what buyers buy next, and what customers who started with this product are worth. All time.", { ...PRODUCT, channels }, async (i, ctx) => { const p = await find(i.product); return { product: p.title, customers: await productCustomers(p.key, chans(i, ctx), p.title) }; }),
  tool("product_top_customers", "A product's best customers", "Customers who spent the most on one product. All time.", { ...PRODUCT, channels, limit }, async (i, ctx) => productTopCustomers((await find(i.product)).key, chans(i, ctx))),
  tool("product_by_month", "A product by month", "Units, net sales and product cost of one product for each month.", { ...PRODUCT, channels }, async (i, ctx) => productTrend((await find(i.product)).key, chans(i, ctx))),
  tool("product_discount_mix", "How a product is sold", "Units of one product sold to new customers and with a discount, and which codes were used.", { ...PRODUCT, ...dates, channels }, async (i, ctx) => productMix((await find(i.product)).key, rangeOf(i), chans(i, ctx))),
  tool("product_order_facts", "How often people order a product", "Orders with one product: how many units at a time, alone or with others, first time or again, and days since they last bought it.", { ...PRODUCT, ...dates, channels }, async (i, ctx) => {
    const p = await find(i.product), { rows, capped } = await ordersForPage(rangeOf(i), chans(i, ctx), "house", 30, false, { product: p.key, limit: 4000 });
    return { product: p.title, capped, ...orderFacts(rows) };
  }),
  tool("products_bought_together", "Products bought together", "Pairs of products most often in the same order.", { ...dates, channels, limit }, (i, ctx) => boughtTogether(rangeOf(i), chans(i, ctx))),
  tool("first_products", "What new customers buy first", "The products in customers' first orders and how many of those customers came back.", { ...dates, channels, limit }, (i, ctx) => firstProducts(rangeOf(i), chans(i, ctx))),
  tool("product_page_funnel", "Product pages to sales", "For each product: visits to its page, adds to cart and purchases.", { ...dates, limit }, (i) => productFunnel(rangeOf(i))),
  tool("reorder_timing", "How soon each product is bought again", "Typical days until customers buy each product again, and the share who do.", { channels, limit }, (i, ctx) => reorderStats(chans(i, ctx))),
];

// ---------------------------------------------------------------- customers

const CUSTOMERS: DataTool[] = [
  tool("customers_summary", "Customers", "New and returning customers, their orders, sales and repeat rates.", { ...dates, channels, compare }, (i, ctx) => both(i, (r) => customerSummary(r, chans(i, ctx)))),
  tool("customer_segments", "Customer segments", "Customers grouped by how recently, how often and how much they buy: champions, loyal, at risk, lost and so on.", { channels }, async (i, ctx) => ({ whatTheyMean: RFM_SEGMENTS, segments: await rfm(chans(i, ctx)) })),
  tool("lifetime_value_curve", "Customer lifetime value", "What an average customer has spent (or earned us) 30 days to a year after their first order.", { channels, profit: z.boolean().optional().describe("Gross profit instead of sales") }, (i, ctx) => ltvCurve(chans(i, ctx), i.profit)),
  tool("lifetime_value_by_source", "Lifetime value by where customers came from", "Lifetime value, profit, repeat rate and cost to win a customer, by first marketing channel, campaign, first product or other source.", { channels, by: enumOf(LTV_DIMS), days: z.union(LTV_WINDOWS.map((w) => z.literal(w)) as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>]).optional().describe("Default 90"), cohort: enumOf(LTV_COHORTS).optional(), limit }, (i, ctx) => ltvBySource(chans(i, ctx), i.by as LtvDim, (i.days ?? 90) as LtvWindow, (i.cohort ?? "12m") as LtvCohort)),
  tool("customer_cohorts", "Cohorts", "Customers by the month of their first order, and how many came back each month after.", { channels, months: z.number().int().min(2).max(36).optional().describe("Default 13") }, (i, ctx) => cohorts(chans(i, ctx), i.months ?? 13)),
  tool("due_to_reorder", "Customers due to buy again", "Customers whose usual time to rebuy a product is near or just passed.", { channels, days_ahead: z.number().int().min(0).max(60).optional(), days_overdue: z.number().int().min(0).max(180).optional(), limit }, (i, ctx) => dueToReorder(chans(i, ctx), { aheadDays: i.days_ahead, overdueDays: i.days_overdue, limit: 500 })),
  tool("after_purchase", "What buyers do after buying", "Website buyers who came back after their order, how soon, what they did, and who bought again.", { ...dates, compare, limit }, (i) => both(i, afterBuy)),
  tool("top_customers", "Best customers", "Customers with the most spent, all time.", { limit, offset }, (i) => prisma.customer.findMany({ orderBy: { totalSpent: "desc" }, take: i.limit ?? 50, skip: i.offset ?? 0, select: { id: true, firstName: true, lastName: true, ordersCount: true, totalSpent: true, firstOrderAt: true, lastOrderAt: true, firstChannel: true, province: true, country: true, tags: true } })),
  tool("get_customer", "One customer", "One customer by Shopify id: orders, products, lifetime totals and profit, first channel, and every visit, email click and order in time order. search_everything finds the id by name.", { customer_id: z.string().min(1), ...credit, limit }, async (i) => {
    const c = creditOf(i), d = await customerDetail(i.customer_id, c.model, c.window);
    if (!d) throw new Error("No customer with that id. search_everything finds one by name.");
    return without(d, "lines");
  }),
  tool("search_everything", "Search", "Find orders, products, SKUs, customers, ads, emails, discount codes, visitors and sales channels by name, number or id.", { query: z.string().min(2) }, (i) => search(i.query, { owner: true, limit: 15 })),
];

// ---------------------------------------------------------------- ads, email, journeys

const ADS: DataTool[] = [
  tool("list_ads", "Ads", "Every Meta, Google and TikTok ad: spend, credited sales, ROAS, new-customer sales, CTR, video hook rate, fatigue, and whether it is a winner or losing.", { ...dates, channels, ...credit, platform: z.enum(["meta", "google", "tiktok"]).optional(), limit }, async (i, ctx) => {
    const rows = (await creatives({ range: rangeOf(i), channels: chans(i, ctx), ...creditOf(i) })).filter((r) => !i.platform || r.platform === i.platform);
    const avg = div(rows.reduce((a, r) => a + r.revenue, 0), rows.reduce((a, r) => a + r.spend, 0)) ?? 0;
    return { averageRoas: avg, ads: rows.sort((a, b) => b.spend - a.spend).map(({ key, ...r }) => ({ id: `${r.platform}:ad:${key}`, ...r, roas: div(r.revenue, r.spend), newCustomerRoas: div(r.newRevenue, r.spend), ctr: div(r.clicks, r.impressions), hookRate: div(r.video3s, r.impressions), verdict: verdict(r, avg).text })) };
  }),
  tool("best_and_worst_ads", "Best and worst ads", "The best and worst ads, ad sets or campaigns on Meta or Google, as on Summary, with small spenders left out.", { ...dates, channels, compare, ...credit, platform: z.enum(["meta", "google"]), level: z.enum(["ad", "adset", "campaign"]).optional().describe("Default ad"), rank_by: z.enum(RANKS).optional().describe("Default roas") }, (i, ctx) => {
    const r = rangeOf(i), c = creditOf(i);
    return adsSection(i.platform, { level: i.level ?? "ad", model: c.model, rank: i.rank_by ?? "roas" }, { range: r, compareRange: compareOf(r, i.compare), channels: chans(i, ctx), window: c.window });
  }),
  tool("get_ad", "One campaign, ad set or ad", "One campaign, ad set or ad by day, with what is inside it and the orders credited to it.", { id: z.string().describe("The key or id another tool gives for it, or platform:level:id, e.g. meta:campaign:123"), ...dates, channels, ...credit, limit }, async (i, ctx) => {
    // Other tools name it by the platform's own id alone.
    const id = i.id.includes(":") ? i.id : (await prisma.adEntity.findFirst({ where: { externalId: i.id }, select: { id: true } }))?.id ?? i.id;
    const c = creditOf(i), d = await adDetail(id, rangeOf(i), chans(i, ctx), c.model, c.window);
    if (!d) throw new Error("Nothing with that id. It looks like meta:campaign:123.");
    return d;
  }),
  tool("email_and_sms_sends", "Email and SMS campaigns and flows", "Every Klaviyo campaign and flow, and one line for everything Shopify Email sent (kind total): sends, opens, clicks, unsubscribes, and the orders and sales Klaviyo claims.", { ...dates, limit, kind: z.enum(["campaign", "flow"]).optional(), channel: z.enum(["email", "sms"]).optional() }, async (i) => {
    const r = rangeOf(i);
    const rows = await prisma.emailStatDaily.groupBy({ by: ["kind", "externalId", "name", "channel"], where: { date: { gte: new Date(r.from), lte: new Date(r.to) }, kind: i.kind, channel: i.channel }, _sum: { recipients: true, opens: true, clicks: true, unsubscribes: true, platOrders: true, platRevenue: true }, _min: { date: true } });
    return rows.map(({ _sum: s, _min, ...x }) => ({ ...x, firstDay: _min.date?.toISOString().slice(0, 10), ...s, platRevenue: Number(s.platRevenue ?? 0), ...((s.opens ?? 0) > (s.recipients ?? 0) ? { rates: "left out: opens here are mostly of emails sent on earlier days" } : { openRate: div(s.opens ?? 0, s.recipients ?? 0), clickRate: div(s.clicks ?? 0, s.recipients ?? 0), unsubscribeRate: div(s.unsubscribes ?? 0, s.recipients ?? 0) }) })).sort((a, b) => b.platRevenue - a.platRevenue);
  }),
  tool("order_paths", "Paths to purchase", "The marketing channels buyers came through before ordering, in order, with how many orders each path brought.", { ...dates, channels, window: lookback, limit }, async (i, ctx) => { const { paths, unseen } = await orderPaths(rangeOf(i), chans(i, ctx), i.window ?? 30); return { orders: paths.length, ordersWithNoVisitSeen: unseen, paths: summarizePaths(paths) }; }),
  tool("buyer_journey", "One buyer's journey", "Every visit and step of the person behind one order or visitor, oldest first.", { order_id: z.string().optional(), visitor_id: z.string().optional(), limit }, async (i) => { if (!i.order_id && !i.visitor_id) throw new Error("Give order_id or visitor_id."); return timeline({ orderId: i.order_id, visitorId: i.visitor_id }); }),
  tool("ad_audiences", "Audiences sent to Meta and Google", "The customer lists the dashboard keeps up to date at Meta and Google: sizes, last update and errors, and purchases sent from our server.", {}, async () => ({ whatEachIs: AUDIENCES, audiences: await prisma.adAudience.findMany({ orderBy: [{ platform: "asc" }, { segment: "asc" }] }), purchasesSent: await prisma.$queryRaw`SELECT platform, COUNT(*)::int sent, COUNT(*) FILTER (WHERE NOT ok)::int failed, MAX("sentAt") last FROM "AdConversionSent" GROUP BY 1` })),
  tool("google_searches", "What people searched on Google", "Google searches behind our paid clicks (Google Ads) and unpaid clicks (Search Console), with clicks and impressions.", { ...dates, limit, kind: z.enum(["paid", "unpaid"]).optional() }, async (i) => {
    const r = rangeOf(i), where = { date: { gte: r.from, lte: r.to } }, take = i.limit ?? 50, order = { _sum: { clicks: "desc" as const } };
    const [paid, unpaid] = await Promise.all([
      i.kind === "unpaid" ? null : prisma.googleSearchTerm.groupBy({ by: ["term"], where: { ...where, level: { not: "keyword" } }, _sum: { clicks: true, impressions: true }, orderBy: order, take }),
      i.kind === "paid" ? null : prisma.gscSearch.groupBy({ by: ["query"], where, _sum: { clicks: true, impressions: true }, _avg: { position: true }, orderBy: order, take }),
    ]);
    return { paid: paid?.map((x) => ({ search: x.term, ...x._sum })), unpaid: unpaid?.map((x) => ({ search: x.query, ...x._sum, averagePosition: x._avg.position })) };
  }),
];

// ---------------------------------------------------------------- website

const dev = (i: { device?: "all" | "mobile" | "desktop" }) => i.device ?? "all";
const choices = (k: keyof typeof FIXED) => z.enum(Object.keys(FIXED[k].choices) as [string, ...string[]]).optional().describe(`${FIXED[k].label}: ${Object.entries(FIXED[k].choices).map(([key, c]) => `${key} = ${c.label}`).join("; ")}`);

const SITE: DataTool[] = [
  tool("live_now", "Who is on the store right now", "Live visitors, what they look at, carts, today's orders and sales, and today's pace against a usual day.", { limit }, async () => { const ch = await includedChannels(); return cached(`live:snapshot:${ch.join(",")}`, 4_000, () => liveData(ch)); }),
  tool("website_overview", "Website health", "Visits, purchases, bounce, rage clicks, dead clicks, errors and speed for the store, by day.", { ...dates, compare, device }, (i) => both(i, (r) => overview(r, dev(i)))),
  tool("conversion_funnel", "Funnel", "Visits reaching each step from landing to purchase, in total or split by device, channel, landing page, new or returning, browser or country.", { ...dates, compare, by: enumOf(SEGMENTS).optional() }, (i) => both(i, async (r) => (await funnel(r, i.by as Segment | undefined, 25)).map(steps))),
  tool("funnel_leaks", "Where the funnel loses the most", "The biggest leaks in the funnel in plain words, worked out like the Funnel page does.", { ...dates, by: enumOf(SEGMENTS).optional().describe("Default device") }, async (i) => {
    const r = rangeOf(i), by = (i.by ?? "device") as Segment;
    const [[all], seg, products, landing, search, fric] = await Promise.all([funnel(r), funnel(r, by), productFunnel(r), landingPages(r), searches(r), friction(r)]);
    return all ? findLeaks({ all, seg, by, products, search, fric, landing, overallHop: HOPS.map(([a, b]) => div(all.steps[b], all.steps[a]) ?? 0) }) : [];
  }),
  tool("visitors_and_buyers", "Visitors and buyers", "Visitors, new visitors, buyers and new buyers.", { ...dates, compare }, (i) => both(i, visitorsVsBuyers)),
  tool("daily_conversion", "Conversion by day", "Visits and purchases for each day.", dates, (i) => dailyConversion(rangeOf(i))),
  tool("landing_pages", "Landing pages", "The pages visits start on: visits, bounce, adds to cart, purchases and sales.", { ...dates, device, limit }, (i) => landingPages(rangeOf(i), dev(i))),
  tool("site_searches", "Searches on the store", "What shoppers typed in the store's own search, how often, and which found nothing.", { ...dates, limit }, (i) => searches(rangeOf(i))),
  tool("friction_points", "Where shoppers get stuck", "Rage clicks, dead clicks and errors by page.", { ...dates, limit }, (i) => friction(rangeOf(i))),
  tool("rage_and_dead_clicks", "Rage clicks and dead clicks", "The buttons and spots people click in anger or that don't react, with visits and purchases for each, and by day.", { ...dates, device, limit }, async (i) => { const r = rangeOf(i); const [spots, byDay] = await Promise.all([frictionGroups(r, dev(i)), frictionDaily(r, dev(i))]); return { spots, byDay }; }),
  tool("page_errors", "Errors on the store", "Script errors shoppers hit, how many visits, on which pages, and the click before.", { ...dates, device, limit }, (i) => errorGroups(rangeOf(i), dev(i))),
  tool("site_speed", "Store speed", "How fast pages load and react for real shoppers, by page and by day.", { ...dates, device, limit }, (i) => speed(rangeOf(i), dev(i))),
  tool("checkout_steps", "Checkout steps", "How many visits reached each step of checkout and the messages shoppers saw there.", { ...dates, limit }, (i) => checkoutSteps(rangeOf(i))),
  tool("exit_pages", "Where visits end", "The pages people leave from, and the last page seen by visits that stopped at each stage.", { ...dates, device, limit }, async (i) => { const r = rangeOf(i); const [exits, last] = await Promise.all([exitPages(r, dev(i)), lastPagesAtStage(r, dev(i))]); return { stages: FUNNEL_STAGES, exits, lastPageByStage: last }; }),
  tool("page_flow", "Paths through the store", "The page-to-page paths visits take and how they end.", { ...dates, device, limit }, (i) => pageFlow(rangeOf(i), dev(i))),
  tool("list_pages", "Every page of the store", "Each page type and page: visits, time, scroll, adds to cart, exits, purchases and sales.", { ...dates, device, compare, limit }, (i) => both(i, (r) => pagesList(r, dev(i)))),
  tool("get_page", "One page or page type", "One page type or page: where people came from and went next, clicks, problems, scroll depth, time spent, devices, channels and speed.", { ...dates, device, limit, page_type: z.string().describe("Key from list_pages: home, product, collection, cart..."), path: z.string().optional().describe("One page of that type, e.g. /products/vanilla") }, async (i) => { const d = await pageDetail(rangeOf(i), dev(i), i.page_type, i.path ?? null); if (!d) throw new Error("No such page type. list_pages gives the keys."); return d; }),
  tool("page_clicks", "What gets clicked on a page", "The most clicked things on one page and how far down people scroll. Without a path: the pages with the most clicks.", { ...dates, limit, path: z.string().optional(), device: z.enum(["mobile", "desktop"]).optional().describe("Default mobile"), clicks: z.enum(["click", "rage_click", "dead_click"]).optional() }, async (i) => {
    if (!i.path) return heatPages(rangeOf(i));
    return { path: i.path, ...without(await heatData(rangeOf(i), i.path, i.device ?? "mobile", i.clicks ?? "click"), "points") };
  }),
  tool("visitors_overview", "Visitors at a glance", "People on the store: new, known, customers, how far they got, sources, landing pages, countries, devices and hours.", { ...dates, channels, compare, device }, (i, ctx) => both(i, (r) => visitorBoard(r, visitorFilters({ dev: i.device }), chans(i, ctx)))),
  tool("list_visitors", "Visitors", "People who visited, latest first: visits, pages, how far they got, orders, channel, search and device.", { ...dates, channels, device, limit, offset, source: z.string().optional().describe("Marketing channel key"), who: z.enum(["all", "new", "returning", "customers"]).optional(), step: z.enum(["all", "product", "cart", "checkout", "bought", "left", "rage"]).optional(), country: z.string().length(2).optional() },
    (i, ctx) => visitorPeople(rangeOf(i), visitorFilters({ dev: i.device, src: i.source, who: i.who, st: i.step, cc: i.country }), chans(i, ctx), Math.min(i.limit ?? 50, 200), i.offset ?? 0)),
  tool("get_visitor", "One visitor", "One visitor: every visit, orders and who they are, when known.", { visitor_id: z.string().min(1), limit }, async (i) => { const d = await visitorDetail(i.visitor_id); if (!d) throw new Error("No visitor with that id."); return without(d, "strips", "marks"); }),
  tool("list_visits", "Visits and recordings", "Store visits with every Recordings page filter: how far they got, shopper, what they did, problems, time of day, video, time spent, pages and order value.", {
    ...dates, device, limit, offset, go: choices("go"), who: choices("who"), did: choices("did"), prob: choices("prob"), hr: choices("hr"), rec: choices("rec"),
    source: z.string().optional().describe("Marketing channel key"), campaign: z.string().optional(), product: z.string().optional().describe("Product handle viewed"), landing_page: z.string().optional(), country: z.string().optional(),
    ...Object.fromEntries(Object.entries(RANGES).flatMap(([k, r]) => [[`${k}min`, z.number().min(0).optional().describe(`${r.label}, at least${r.unit === "time" ? ", seconds" : ""}`)], [`${k}max`, z.number().min(0).optional()]])),
    sort: z.enum(["newest", "longest", "frustrated"]).optional(),
  }, async (input) => {
    const i = input as typeof input & Record<string, unknown>;
    const given: Record<string, unknown> = { ...i, src: i.source, camp: i.campaign, prod: i.product, land: i.landing_page, cc: i.country };
    const d = await sessionList({ range: rangeOf(i), device: dev(i), sort: i.sort === "newest" ? null : i.sort, limit: Math.min(i.limit ?? 50, 200), offset: i.offset, ...recFilters((k) => (given[k] == null ? null : String(given[k]))) });
    return { total: d.total, recorded: d.recorded, problemsMean: Object.fromEntries(FLAGS.map((f) => [f.key, f.label])), visits: d.sessions.map((s) => ({ ...s, outcome: outcomeLabel(s), problems: d.marks.get(s.id)?.flags })) };
  }),
  tool("get_visit", "One visit, step by step", "Everything about one visit: each step, checkout, what the recording shows, their other visits, order history, and how it compares. Typed text is hidden.", { visit_id: z.string().min(1) }, async (i) => {
    const [d, breakdown] = await Promise.all([visitDossier(i.visit_id), getAnalysis(i.visit_id)]);
    if (!d) throw new Error("No visit with that id. list_visits gives ids.");
    return { visitorId: d.visitorId, recorded: d.recorded, details: d.text, breakdown: breakdown?.report ?? null };
  }),
];

// ---------------------------------------------------------------- alerts, data quality, saved reports and lists

const value = async (key: string) => (await prisma.setting.findUnique({ where: { key } }))?.value ?? null;
const reportFor = async (id: string, viewer: string | null) => {
  const r = await prisma.report.findUnique({ where: { id } });
  return r && !r.deletedAt && roleOf(r, viewer, viewer) ? r : null;
};

const REST: DataTool[] = [
  tool("alerts", "Alerts", "Unusual moves of the last 14 days with likely causes, this week's leaks, what is worth a look, and the latest daily summary.", { limit }, async () => {
    const [moves, leaks, look, digest] = await Promise.all([openAnomalies(), weekLeaks(), worthALook(10), prisma.insight.findFirst({ where: { kind: "daily_digest" }, orderBy: { createdAt: "desc" } })]);
    return { moves, leaks, worthALook: look, dailySummary: digest?.data ?? null };
  }),
  tool("data_checks", "Is the data right?", "The hourly checks of our numbers against Shopify, Meta, Google, Klaviyo, Inventory Hub and Veeqo: what was compared, what matched, what didn't.", { failed_only: z.boolean().optional() }, async (i) => {
    const run = await value("data_checks") as { checks?: { ok: boolean }[] } | null;
    return run && i.failed_only ? { ...run, checks: run.checks?.filter((c) => !c.ok) } : run;
  }),
  tool("tracking_stats", "Is our tracking working?", "How well our own tracking recognizes shoppers and what it catches.", {}, () => trackingStats()),
  tool("what_tracking_added", "What our tracking added", "What our own tracking knows that Shopify, Meta, Google and Klaviyo did not get on their own.", { ...dates, compare, limit }, async (i) => ({ ...await both(i, async (r) => { const [o, people] = await Promise.all([orderLift(r), identityLift(r)]); return { orders: summarize(o.rows), people }; }), platforms: await getLift() })),
  tool("list_saved_reports", "Saved reports", "Reports the person who connected this app can open: their own, shared with them or with the team.", {}, async (_i, ctx) => {
    const rows = await prisma.report.findMany({ where: { deletedAt: null }, orderBy: { updatedAt: "desc" }, take: 500 });
    return rows.filter((r) => roleOf(r, ctx.viewer, ctx.viewer)).map((r) => ({ id: r.id, name: r.name, folder: r.folder, description: r.description, by: r.ownerName, updatedAt: r.updatedAt }));
  }),
  tool("run_saved_report", "Run a saved report", "The numbers of one saved report for any dates.", { report_id: z.string(), ...dates, channels, compare }, async (i, ctx) => {
    const r = await reportFor(i.report_id, ctx.viewer);
    if (!r) throw new Error("No such report. list_saved_reports gives ids.");
    const range = rangeOf(i), out: unknown[] = [];
    for (const b of blocksOf(r.blocks)) if (b.spec?.q.metrics.length) out.push({ title: b.spec.title, result: await runReport(toEngine(b.spec), { range, compare: compareOf(range, i.compare), channels: chans(i, ctx) }).catch((e: Error) => ({ problem: e.message })) });
    return { name: r.name, range, charts: out };
  }),
  tool("list_saved_lists", "Saved lists", "Lists of orders, customers, products, ads, visitors or recordings the person who connected this app can open.", { kind: z.enum(LIST_KINDS).optional() }, (i, ctx) => visibleLists(ctx.viewer, i.kind)),
  tool("get_saved_list", "One saved list", "What is in one saved list, and how it compares with everyone else in the dates.", { list_id: z.string(), ...dates, limit }, async (i, ctx) => {
    const l = await openList(i.list_id, ctx.viewer);
    if (!l) throw new Error("No such list. list_saved_lists gives ids.");
    const ids = l.items.map((x) => x.refId), [table, versus] = await Promise.all([listTable(l.kind, ids.slice(0, i.limit ?? 50)), listCompare(l.kind, ids, rangeOf(i))]);
    return { name: l.name, kind: l.kind, count: ids.length, ...table, versusEveryoneElse: versus };
  }),
  tool("targets_and_costs_setup", "Targets and expense rules", "The targets set for the numbers and every expense and fee rule used in profit.", {}, async () => ({ targets: await value("targets"), expenseRules: await prisma.expenseRule.findMany({ orderBy: { createdAt: "desc" } }) })),
];

export const PAGE_TOOLS: DataTool[] = [...STORE, ...PRODUCTS, ...CUSTOMERS, ...ADS, ...SITE, ...REST];
