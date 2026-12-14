// The metric engine behind every number card. All sales metrics respect the
// selected sales channels; ad spend, website and email metrics are store-wide.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { dayKey, daysBetween, eachDay, STORE_TZ, utcBounds, type Range } from "./tz";
import { HUMAN } from "./site/common";

export type Fmt = "money" | "int" | "pct" | "ratio" | "num" | "duration";
export type CardDef = { key: string; label: string; fmt: Fmt; good: "up" | "down" | "neutral"; formula: string; section: string };

const n = (v: unknown) => (v == null ? 0 : Number(v));
const div = (a: number, b: number) => (b ? a / b : 0);

// ------------------------------------------------------------------ store

export type StoreAgg = {
  orders: number; paidOrders: number; units: number; grossSales: number; discounts: number; returns: number; netSales: number;
  shippingCharged: number; taxes: number; totalSales: number; cogs: number; uncostedOrders: number; uncostedSales: number;
  shippingCost: number; carrierAdjustment: number; paymentFees: number; newCustomers: number; returningCustomers: number;
  newRevenue: number; returningRevenue: number; refundedOrders: number; cancelled: number; customers: number;
};

/**
 * Sales figures come from Shopify's sales ledger (SaleEntry), summed by the day each sale, edit or refund
 * happened, for every order that is not a test: the same rule as Shopify's own sales reports, so they match.
 * (A cancelled order shows as a sale on its day and a return on the day it was refunded.)
 * Costs and customer counts come from the orders placed in the period; a cancelled order carries no cost.
 */
export async function storeAgg(r: Range, channels: string[]): Promise<StoreAgg> {
  const b = utcBounds(r);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const net = Prisma.sql`(e.gross - e.discounts - e.returns)`;
  const [[sales], [orders]] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT COUNT(*) FILTER (WHERE e.counted)::int orders,
             COALESCE(SUM(e.units),0)::int units,
             COALESCE(SUM(e.gross),0) "grossSales", COALESCE(SUM(e.discounts),0) discounts, COALESCE(SUM(e.returns),0) returns,
             COALESCE(SUM(${net}),0) "netSales", COALESCE(SUM(e.shipping),0) "shippingCharged", COALESCE(SUM(e.taxes),0) taxes,
             COALESCE(SUM(${net} + e.shipping + e.taxes + e.other),0) "totalSales",
             COALESCE(SUM(${net}) FILTER (WHERE o."isFirstOrder"),0) "newRevenue",
             COALESCE(SUM(${net}) FILTER (WHERE NOT o."isFirstOrder"),0) "returningRevenue",
             COUNT(DISTINCT e."orderId") FILTER (WHERE e.returns > 0)::int "refundedOrders"
        FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
       WHERE NOT o.test AND e."happenedAt" >= ${b.gte} AND e."happenedAt" < ${b.lt} ${ch}`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT COUNT(*) FILTER (WHERE "totalSales" > 0)::int "paidOrders",
             COALESCE(SUM(cogs) FILTER (WHERE "cancelledAt" IS NULL),0) cogs,
             COUNT(*) FILTER (WHERE "cancelledAt" IS NULL AND (cogs IS NULL OR "uncostedLines" > 0) AND "netSales" > 0)::int "uncostedOrders",
             COALESCE(SUM("netSales") FILTER (WHERE "cancelledAt" IS NULL AND (cogs IS NULL OR "uncostedLines" > 0)),0) "uncostedSales",
             COALESCE(SUM(COALESCE("shippingCost",0) + COALESCE(a.amount,0)) FILTER (WHERE "cancelledAt" IS NULL),0) "shippingCost",
             COALESCE(SUM(a.amount) FILTER (WHERE "cancelledAt" IS NULL),0) "carrierAdjustment",
             COALESCE(SUM("paymentFees") FILTER (WHERE "cancelledAt" IS NULL),0) "paymentFees",
             COUNT(DISTINCT "customerId") FILTER (WHERE "isFirstOrder")::int "newCustomers",
             COUNT(DISTINCT "customerId") FILTER (WHERE NOT "isFirstOrder")::int "returningCustomers",
             COUNT(DISTINCT "customerId")::int customers,
             COUNT(*) FILTER (WHERE "cancelledAt" IS NOT NULL)::int cancelled
        FROM "Order" o LEFT JOIN "ShippingAdjustment" a ON a."orderId" = o.id
       WHERE NOT test AND "processedAt" >= ${b.gte} AND "processedAt" < ${b.lt} ${ch}`,
  ]);
  const o = {} as StoreAgg;
  for (const [k, v] of Object.entries({ ...sales, ...orders })) (o as Record<string, number>)[k] = n(v);
  return o;
}

export async function dailyStore(r: Range, channels: string[]) {
  const b = utcBounds(r);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const day = (col: Prisma.Sql) => Prisma.sql`to_char((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM-DD')`;
  const [sales, costs] = await Promise.all([
    prisma.$queryRaw<{ day: string; orders: number; net: unknown; total: unknown; shipch: unknown }[]>`
      SELECT ${day(Prisma.sql`e."happenedAt"`)} AS day, COUNT(*) FILTER (WHERE e.counted)::int orders,
             SUM(e.gross - e.discounts - e.returns) net, SUM(e.gross - e.discounts - e.returns + e.shipping + e.taxes + e.other) total, SUM(e.shipping) shipch
        FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
       WHERE NOT o.test AND e."happenedAt" >= ${b.gte} AND e."happenedAt" < ${b.lt} ${ch}
       GROUP BY 1`,
    prisma.$queryRaw<{ day: string; cogs: unknown; ship: unknown; fees: unknown; newc: number; paid: number }[]>`
      SELECT ${day(Prisma.sql`o."processedAt"`)} AS day, SUM(COALESCE(cogs,0)) FILTER (WHERE "cancelledAt" IS NULL) cogs,
             SUM(COALESCE("shippingCost",0) + COALESCE(a.amount,0)) FILTER (WHERE "cancelledAt" IS NULL) ship, SUM(COALESCE("paymentFees",0)) FILTER (WHERE "cancelledAt" IS NULL) fees,
             COUNT(*) FILTER (WHERE "isFirstOrder")::int newc, COUNT(*) FILTER (WHERE "totalSales" > 0)::int paid
        FROM "Order" o LEFT JOIN "ShippingAdjustment" a ON a."orderId" = o.id
       WHERE NOT test AND "processedAt" >= ${b.gte} AND "processedAt" < ${b.lt} ${ch}
       GROUP BY 1`,
  ]);
  const s = new Map(sales.map((x) => [x.day, x])), c = new Map(costs.map((x) => [x.day, x]));
  return eachDay(r.from, r.to).map((d) => {
    const x = s.get(d), y = c.get(d);
    return { day: d, orders: x?.orders ?? 0, netSales: n(x?.net), totalSales: n(x?.total), shippingCharged: n(x?.shipch), cogs: n(y?.cogs), shippingCost: n(y?.ship), paymentFees: n(y?.fees), newCustomers: y?.newc ?? 0, paidOrders: y?.paid ?? 0 };
  });
}

// ------------------------------------------------------------------ ads

export type AdAgg = { platform: string; spend: number; impressions: number; clicks: number; platPurchases: number; platValue: number };

export async function adAgg(r: Range): Promise<AdAgg[]> {
  const rows = await prisma.adStatDaily.groupBy({
    by: ["platform"], where: { date: { gte: new Date(r.from), lte: new Date(r.to) } },
    _sum: { spend: true, impressions: true, clicks: true, platPurchases: true, platValue: true },
  });
  const manual = await prisma.manualSpend.groupBy({ by: ["channel"], where: { date: { gte: new Date(r.from), lte: new Date(r.to) } }, _sum: { amount: true } });
  return [
    ...rows.map((x) => ({ platform: x.platform, spend: n(x._sum.spend), impressions: n(x._sum.impressions), clicks: n(x._sum.clicks), platPurchases: n(x._sum.platPurchases), platValue: n(x._sum.platValue) })),
    ...manual.map((x) => ({ platform: `manual:${x.channel}`, spend: n(x._sum.amount), impressions: 0, clicks: 0, platPurchases: 0, platValue: 0 })),
  ];
}

export async function dailySpend(r: Range) {
  const rows = await prisma.$queryRaw<{ day: string; spend: unknown }[]>`
    SELECT to_char(date, 'YYYY-MM-DD') AS day, SUM(spend) spend FROM "AdStatDaily" WHERE date >= ${new Date(r.from)} AND date <= ${new Date(r.to)} GROUP BY 1
    UNION ALL
    SELECT to_char(date, 'YYYY-MM-DD') AS day, SUM(amount) spend FROM "ManualSpend" WHERE date >= ${new Date(r.from)} AND date <= ${new Date(r.to)} GROUP BY 1`;
  const m = new Map<string, number>();
  for (const x of rows) m.set(x.day, (m.get(x.day) ?? 0) + n(x.spend));
  return eachDay(r.from, r.to).map((day) => ({ day, spend: m.get(day) ?? 0 }));
}

// ------------------------------------------------------------------ expenses

/** Custom expenses in the range: fixed monthly spread by day, one-time on its date, % of revenue, per order, per item. */
export async function expenseTotal(r: Range, channels: string[], agg: StoreAgg): Promise<{ total: number; byCategory: Record<string, number> }> {
  const rules = await prisma.expenseRule.findMany({ where: { kind: { in: ["fixed_monthly", "one_time", "pct_revenue", "per_order", "per_item"] } } });
  const byCategory: Record<string, number> = {};
  let total = 0;
  for (const e of rules) {
    if (e.channelKeys.length && !e.channelKeys.some((k) => channels.includes(k))) continue;
    const start = e.startDate.toISOString().slice(0, 10);
    const end = e.endDate ? e.endDate.toISOString().slice(0, 10) : "9999-12-31";
    const from = r.from > start ? r.from : start;
    const to = r.to < end ? r.to : end;
    if (from > to) continue;
    const amt = Number(e.amount);
    let v = 0;
    const share = daysBetween(from, to) / daysBetween(r.from, r.to); // part of the range the rule is active
    if (e.kind === "fixed_monthly") v = amt * 12 / 365 * daysBetween(from, to);
    else if (e.kind === "one_time") v = start >= r.from && start <= r.to ? amt : 0;
    else if (e.kind === "pct_revenue") v = agg.netSales * amt / 100 * share;
    else if (e.kind === "per_order") v = agg.orders * amt * share;
    else if (e.kind === "per_item") v = agg.units * amt * share;
    byCategory[e.category] = (byCategory[e.category] ?? 0) + v;
    total += v;
  }
  return { total, byCategory };
}

// ------------------------------------------------------------------ web

export type WebAgg = { visitors: number; newVisitors: number; sessions: number; bounces: number; pageviews: number; engagedMs: number; buyers: number; purchaseSessions: number; atcSessions: number; checkoutSessions: number };

export async function webAgg(r: Range): Promise<WebAgg> {
  const b = utcBounds(r);
  const [row] = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT COUNT(DISTINCT s."visitorId")::int visitors,
           COUNT(DISTINCT s."visitorId") FILTER (WHERE v."firstSeen" >= ${b.gte})::int "newVisitors",
           COUNT(*)::int sessions,
           COUNT(*) FILTER (WHERE s.pageviews <= 1 AND s."engagedMs" < 10000)::int bounces,
           COALESCE(SUM(s.pageviews),0)::int pageviews,
           COALESCE(SUM(s."engagedMs"),0)::bigint "engagedMs",
           COUNT(DISTINCT s."visitorId") FILTER (WHERE s."orderId" IS NOT NULL)::int buyers,
           COUNT(*) FILTER (WHERE s."orderId" IS NOT NULL)::int "purchaseSessions",
           COUNT(*) FILTER (WHERE s."maxStep" >= 4)::int "atcSessions",
           COUNT(*) FILTER (WHERE s."maxStep" >= 6)::int "checkoutSessions"
      FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId"
     WHERE ${HUMAN} AND s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt}`;
  const o = {} as WebAgg;
  for (const [k, v] of Object.entries(row)) (o as Record<string, number>)[k] = n(v);
  return o;
}

// ------------------------------------------------------------------ email

export async function emailAgg(r: Range) {
  const rows = await prisma.emailStatDaily.groupBy({ by: ["channel"], where: { date: { gte: new Date(r.from), lte: new Date(r.to) } }, _sum: { recipients: true, opens: true, clicks: true, platRevenue: true, platOrders: true, unsubscribes: true } });
  const get = (c: string) => rows.find((x) => x.channel === c)?._sum;
  return {
    emailRevenue: n(get("email")?.platRevenue), smsRevenue: n(get("sms")?.platRevenue),
    emailRecipients: n(get("email")?.recipients), emailClicks: n(get("email")?.clicks), emailOpens: n(get("email")?.opens),
    smsRecipients: n(get("sms")?.recipients), smsClicks: n(get("sms")?.clicks),
  };
}

// ------------------------------------------------------------------ House attribution totals

export async function attributedByChannel(r: Range, channels: string[], model: string, window: number) {
  const b = utcBounds(r);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  return prisma.$queryRaw<{ channel: string; revenue: unknown; orders: unknown; newOrders: unknown; profit: unknown }[]>`
    SELECT c.channel, SUM(c.revenue) revenue, SUM(c.weight) orders, SUM(c.weight) FILTER (WHERE c."isNewCustomer") "newOrders", SUM(c.profit) profit
      FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
     WHERE c.model = ${model} AND c.window = ${window} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch}
     GROUP BY 1 ORDER BY 2 DESC`;
}

// ------------------------------------------------------------------ summary

export type Totals = Record<string, number>;

export async function computeTotals(r: Range, channels: string[]): Promise<Totals> {
  const [s, ads, web, email] = await Promise.all([storeAgg(r, channels), adAgg(r), webAgg(r), emailAgg(r)]);
  const exp = await expenseTotal(r, channels, s);
  const spend = ads.reduce((a, x) => a + x.spend, 0);
  const byP = (p: string) => ads.find((x) => x.platform === p) ?? { spend: 0, impressions: 0, clicks: 0, platPurchases: 0, platValue: 0 };
  const grossProfit = s.netSales + s.shippingCharged - s.cogs;
  const cmBeforeAds = grossProfit - s.shippingCost - s.paymentFees;
  const contribution = cmBeforeAds - spend;
  const netProfit = contribution - exp.total;
  const first = await prisma.webSession.aggregate({ _min: { startedAt: true } });
  const trackedFrom = first._min.startedAt ? dayKey(first._min.startedAt) : null;
  const tracked: Range | null = trackedFrom && trackedFrom <= r.to ? { ...r, from: trackedFrom > r.from ? trackedFrom : r.from } : null;
  const [ownAttr, ownAds] = tracked ? await Promise.all([attributedByChannel(tracked, channels, "house", 30), adAgg(tracked)]) : [[], []];
  const t: Totals = {
    ...s, adSpend: spend, expenses: exp.total,
    aov: div(s.netSales, s.paidOrders), unitsPerOrder: div(s.units, s.orders),
    grossProfit, grossMargin: div(grossProfit, s.netSales + s.shippingCharged),
    cmBeforeAds, contribution, contributionMargin: div(contribution, s.netSales), netProfit, netMargin: div(netProfit, s.netSales),
    profitPerOrder: div(netProfit, s.orders),
    mer: div(s.netSales, spend), cac: div(spend, s.customers), ncac: div(spend, s.newCustomers), ncroas: div(s.newRevenue, spend),
    breakEvenRoas: cmBeforeAds > 0 ? div(s.netSales, cmBeforeAds) : 0,
    poas: div(grossProfit - s.shippingCost - s.paymentFees, spend),
    refundRate: div(s.returns, s.grossSales), costCoverage: 1 - div(s.uncostedSales, s.netSales),
    returningRate: div(s.returningCustomers, s.customers),
    ...web,
    visitorToBuyer: div(web.buyers, web.visitors), sessionCvr: div(web.purchaseSessions, web.sessions), bounceRate: div(web.bounces, web.sessions),
    pagesPerSession: div(web.pageviews, web.sessions), avgEngagedSec: div(web.engagedMs / 1000, web.sessions),
    atcRate: div(web.atcSessions, web.sessions), checkoutRate: div(web.checkoutSessions, web.sessions), checkoutCompletion: div(web.purchaseSessions, web.checkoutSessions),
    ...email,
  };
  for (const p of ["meta", "google", "tiktok"]) {
    const a = byP(p);
    t[`${p}Spend`] = a.spend; t[`${p}Impressions`] = a.impressions; t[`${p}Clicks`] = a.clicks;
    t[`${p}Cpm`] = div(a.spend, a.impressions / 1000); t[`${p}Ctr`] = div(a.clicks, a.impressions); t[`${p}Cpc`] = div(a.spend, a.clicks);
    // Our own model (House, 30-day window), counted only over the days our pixel was already tracking,
    // so days with no journey data don't drag the number down.
    const own = Number(ownAttr.find((x) => x.channel === `${p}_paid`)?.revenue ?? 0);
    const ownSpend = ownAds.find((x) => x.platform === p)?.spend ?? 0;
    t[`${p}Revenue`] = own; t[`${p}Roas`] = div(own, ownSpend);
    t[`${p}PlatPurchases`] = a.platPurchases; t[`${p}PlatRevenue`] = a.platValue; t[`${p}PlatRoas`] = div(a.platValue, a.spend);
  }
  return t;
}

export const CARDS: CardDef[] = [
  // Store
  { section: "Store", key: "totalSales", label: "Total sales", fmt: "money", good: "up", formula: "Net sales + shipping charged + taxes in the selected channels, counted on the day each sale or refund happened: the same figure as Shopify's sales reports" },
  { section: "Store", key: "netSales", label: "Net sales", fmt: "money", good: "up", formula: "Gross sales - discounts - returns, from Shopify's own sales ledger (gift cards are not sales)" },
  { section: "Store", key: "grossSales", label: "Gross sales", fmt: "money", good: "up", formula: "Line price x quantity, before discounts" },
  { section: "Store", key: "orders", label: "Orders", fmt: "int", good: "up", formula: "Orders placed in the period that sold at least one product, as Shopify counts them (a later cancellation shows under Returns)" },
  { section: "Store", key: "aov", label: "AOV", fmt: "money", good: "up", formula: "Net sales / orders with a value above $0" },
  { section: "Store", key: "units", label: "Units sold", fmt: "int", good: "up", formula: "Sum of line quantities" },
  { section: "Store", key: "newCustomers", label: "New customers", fmt: "int", good: "up", formula: "Customers whose first order is in the period" },
  { section: "Store", key: "returningCustomers", label: "Returning customers", fmt: "int", good: "up", formula: "Customers with an earlier order who ordered again in the period" },
  { section: "Store", key: "newRevenue", label: "New-customer revenue", fmt: "money", good: "up", formula: "Net sales from first orders" },
  { section: "Store", key: "returningRevenue", label: "Returning revenue", fmt: "money", good: "up", formula: "Net sales from repeat orders" },
  { section: "Store", key: "discounts", label: "Discounts", fmt: "money", good: "down", formula: "Product discounts on lines (free-shipping discounts are taken off shipping charged)" },
  { section: "Store", key: "returns", label: "Returns", fmt: "money", good: "down", formula: "Returned products and refund adjustments, on the day of the refund" },
  { section: "Store", key: "refundRate", label: "Refund rate", fmt: "pct", good: "down", formula: "Returns / gross sales" },
  { section: "Store", key: "shippingCharged", label: "Shipping charged", fmt: "money", good: "neutral", formula: "Shipping paid by customers, after free-shipping discounts and shipping refunds" },
  { section: "Store", key: "taxes", label: "Taxes", fmt: "money", good: "neutral", formula: "Collected taxes (not counted in profit)" },
  // Profit
  { section: "Profit", key: "cogs", label: "COGS", fmt: "money", good: "down", formula: "Unit cost x quantity, cost in effect on the order date (Inventory Hub); cancelled orders carry no cost" },
  { section: "Profit", key: "grossProfit", label: "Gross profit", fmt: "money", good: "up", formula: "Net sales + shipping charged - COGS" },
  { section: "Profit", key: "grossMargin", label: "Gross margin", fmt: "pct", good: "up", formula: "Gross profit / (net sales + shipping charged)" },
  { section: "Profit", key: "shippingCost", label: "Shipping cost", fmt: "money", good: "down", formula: "Price paid for each label, read from Veeqo (where Veeqo has none, Inventory Hub's figure, else the shipping rule), plus each order's share of what UPS, Amazon Shipping and USPS billed above or below those label prices that month, from the carrier invoices in FBM" },
  { section: "Profit", key: "paymentFees", label: "Payment fees", fmt: "money", good: "down", formula: "Shopify Payments fees, else the gateway rule" },
  { section: "Profit", key: "adSpend", label: "Ad spend", fmt: "money", good: "neutral", formula: "Meta + Google Ads + TikTok + manual spend" },
  { section: "Profit", key: "contribution", label: "Contribution margin", fmt: "money", good: "up", formula: "Gross profit - shipping cost - payment fees - ad spend" },
  { section: "Profit", key: "expenses", label: "Custom expenses", fmt: "money", good: "down", formula: "Fixed monthly costs spread by day, one-time costs, % of revenue, per order and per item" },
  { section: "Profit", key: "netProfit", label: "Net profit", fmt: "money", good: "up", formula: "Contribution margin - custom expenses" },
  { section: "Profit", key: "netMargin", label: "Net margin", fmt: "pct", good: "up", formula: "Net profit / net sales" },
  { section: "Profit", key: "profitPerOrder", label: "Profit per order", fmt: "money", good: "up", formula: "Net profit / orders" },
  { section: "Profit", key: "costCoverage", label: "COGS coverage", fmt: "pct", good: "up", formula: "Share of net sales whose lines all have a unit cost" },
  // Marketing
  { section: "Marketing", key: "mer", label: "MER", fmt: "ratio", good: "up", formula: "Net sales (selected channels) / total ad spend" },
  { section: "Marketing", key: "ncroas", label: "New-customer ROAS", fmt: "ratio", good: "up", formula: "New-customer revenue / ad spend" },
  { section: "Marketing", key: "cac", label: "CAC", fmt: "money", good: "down", formula: "Ad spend / customers who ordered" },
  { section: "Marketing", key: "ncac", label: "New-customer CAC", fmt: "money", good: "down", formula: "Ad spend / new customers" },
  { section: "Marketing", key: "poas", label: "POAS", fmt: "ratio", good: "up", formula: "(Gross profit - shipping cost - payment fees) / ad spend" },
  { section: "Marketing", key: "breakEvenRoas", label: "Break-even ROAS", fmt: "ratio", good: "down", formula: "1 / contribution margin % before ads" },
  // Platforms
  ...(["meta", "google", "tiktok"] as const).flatMap((p) => {
    const L = { meta: "Meta", google: "Google Ads", tiktok: "TikTok" }[p];
    return [
      { section: L, key: `${p}Spend`, label: `${L} spend`, fmt: "money" as Fmt, good: "neutral" as const, formula: `Spend reported by ${L}` },
      { section: L, key: `${p}Roas`, label: `${L} ROAS (our model)`, fmt: "ratio" as Fmt, good: "up" as const, formula: `Revenue our House model credits to ${L} ads / ${L} spend, over the days in the period that our own pixel was tracking (it started Dec 9, 2026). Refreshed every hour.` },
      { section: L, key: `${p}Revenue`, label: `${L} revenue (our model)`, fmt: "money" as Fmt, good: "up" as const, formula: `Revenue our House model credits to ${L} ads, from real orders matched to tracked visits` },
      { section: L, key: `${p}PlatRoas`, label: `${L} ROAS (platform-reported)`, fmt: "ratio" as Fmt, good: "up" as const, formula: `${L}'s own purchase value / spend. Platforms double count; compare with House on the Attribution page.` },
      { section: L, key: `${p}PlatRevenue`, label: `${L} revenue (platform-reported)`, fmt: "money" as Fmt, good: "up" as const, formula: `Purchase value ${L} reports for its ads` },
      { section: L, key: `${p}Cpm`, label: `${L} CPM`, fmt: "money" as Fmt, good: "down" as const, formula: "Spend / impressions x 1,000" },
      { section: L, key: `${p}Ctr`, label: `${L} CTR`, fmt: "pct" as Fmt, good: "up" as const, formula: "Link clicks / impressions" },
      { section: L, key: `${p}Cpc`, label: `${L} CPC`, fmt: "money" as Fmt, good: "down" as const, formula: "Spend / link clicks" },
    ];
  }),
  // Website
  { section: "Website", key: "visitors", label: "Visitors", fmt: "int", good: "up", formula: "Unique visitors seen by our pixel, real people only (known bots and one-page scraper visits removed)" },
  { section: "Website", key: "newVisitors", label: "New visitors", fmt: "int", good: "up", formula: "Visitors first seen in the period" },
  { section: "Website", key: "sessions", label: "Sessions", fmt: "int", good: "up", formula: "Visits; a new session starts after 30 minutes idle or a new campaign" },
  { section: "Website", key: "buyers", label: "Buyers", fmt: "int", good: "up", formula: "Visitors with a purchase" },
  { section: "Website", key: "visitorToBuyer", label: "Visitor to buyer", fmt: "pct", good: "up", formula: "Buyers / visitors" },
  { section: "Website", key: "sessionCvr", label: "Session conversion", fmt: "pct", good: "up", formula: "Sessions with a purchase / sessions" },
  { section: "Website", key: "atcRate", label: "Add-to-cart rate", fmt: "pct", good: "up", formula: "Sessions with an add to cart / sessions" },
  { section: "Website", key: "checkoutRate", label: "Checkout start rate", fmt: "pct", good: "up", formula: "Sessions that started checkout / sessions" },
  { section: "Website", key: "checkoutCompletion", label: "Checkout completion", fmt: "pct", good: "up", formula: "Purchases / checkouts started" },
  { section: "Website", key: "bounceRate", label: "Bounce rate", fmt: "pct", good: "down", formula: "Single-page sessions under 10 seconds / sessions" },
  { section: "Website", key: "pagesPerSession", label: "Pages per session", fmt: "num", good: "up", formula: "Page views / sessions" },
  { section: "Website", key: "avgEngagedSec", label: "Avg engaged time", fmt: "duration", good: "up", formula: "Time the tab was visible and active, per session" },
  // Email & SMS
  { section: "Email & SMS", key: "emailRevenue", label: "Email revenue (Klaviyo-reported)", fmt: "money", good: "up", formula: "Revenue Klaviyo attributes to email (opens count, so it over-claims)" },
  { section: "Email & SMS", key: "smsRevenue", label: "SMS revenue (Klaviyo-reported)", fmt: "money", good: "up", formula: "Revenue Klaviyo attributes to SMS" },
  { section: "Email & SMS", key: "emailClicks", label: "Email clicks", fmt: "int", good: "up", formula: "Clicks on emails" },
  { section: "Email & SMS", key: "emailRecipients", label: "Emails delivered", fmt: "int", good: "neutral", formula: "Recipients of campaigns and flows" },
];

export const SECTIONS = ["Store", "Profit", "Marketing", "Meta", "Google Ads", "TikTok", "Website", "Email & SMS"];
