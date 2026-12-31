// The metric engine behind every number card. All sales metrics respect the
// selected sales channels; ad spend, website and email metrics are store-wide.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { daysBetween, eachDay, rangeKey, STORE_TZ, utcBounds, type Range } from "./tz";
import { adPart, adWeight, dayCut, dayWeight, groupCut } from "./day-cut";
import { HUMAN } from "./site/common";
import { isTerm, termText } from "./glossary";
import { shared } from "./timed";

export type Fmt = "money" | "int" | "pct" | "ratio" | "num" | "duration";
export type CardDef = { key: string; label: string; fmt: Fmt; good: "up" | "down" | "neutral"; formula: string; section: string };

const n = (v: unknown) => (v == null ? 0 : Number(v));
const div = (a: number, b: number) => (b ? a / b : 0);

// ------------------------------------------------------------------ store

export type StoreAgg = {
  orders: number; paidOrders: number; units: number; grossSales: number; discounts: number; returns: number; netSales: number;
  shippingCharged: number; taxes: number; totalSales: number; cogs: number; uncostedOrders: number; uncostedSales: number;
  shippingCost: number; carrierAdjustment: number; paymentFees: number; channelFees: number; newCustomers: number; returningCustomers: number;
  newRevenue: number; returningRevenue: number; refundedOrders: number; cancelled: number; customers: number;
};

const NO_SALES: StoreAgg = {
  orders: 0, paidOrders: 0, units: 0, grossSales: 0, discounts: 0, returns: 0, netSales: 0, shippingCharged: 0, taxes: 0, totalSales: 0, cogs: 0, uncostedOrders: 0, uncostedSales: 0,
  shippingCost: 0, carrierAdjustment: 0, paymentFees: 0, channelFees: 0, newCustomers: 0, returningCustomers: 0, newRevenue: 0, returningRevenue: 0, refundedOrders: 0, cancelled: 0, customers: 0,
};

/**
 * Sales figures come from Shopify's sales ledger (SaleEntry), summed by the day each sale, edit or refund
 * happened, for every order that is not a test: the same rule as Shopify's own sales reports, so they match.
 * (A cancelled order shows as a sale on its day and a return on the day it was refunded.)
 * Costs and customer counts come from the orders placed in the period; a cancelled order carries no cost.
 */
export async function storeAgg(r: Range, channels: string[]): Promise<StoreAgg> {
  return (await storeRows(r, channels, false)).get("")!;
}

/** The same figures for each sales channel on its own (channels with nothing in these dates are left out). */
export function storeAggByChannel(r: Range, channels: string[]): Promise<Map<string, StoreAgg>> {
  return storeRows(r, channels, true);
}

async function storeRows(r: Range, channels: string[], split: boolean): Promise<Map<string, StoreAgg>> {
  const b = utcBounds(r);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const net = Prisma.sql`(e.gross - e.discounts - e.returns)`;
  const k = split ? Prisma.sql`o."channelKey"` : Prisma.sql`''::text`, group = split ? Prisma.sql`GROUP BY 1` : Prisma.empty;
  const [sales, orders] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT ${k} k, COUNT(*) FILTER (WHERE e.counted)::int orders,
             COALESCE(SUM(e.units),0)::int units,
             COALESCE(SUM(e.gross),0) "grossSales", COALESCE(SUM(e.discounts),0) discounts, COALESCE(SUM(e.returns),0) returns,
             COALESCE(SUM(${net}),0) "netSales", COALESCE(SUM(e.shipping),0) "shippingCharged", COALESCE(SUM(e.taxes),0) taxes,
             COALESCE(SUM(${net} + e.shipping + e.taxes + e.other),0) "totalSales",
             COALESCE(SUM(${net}) FILTER (WHERE o."isFirstOrder"),0) "newRevenue",
             COALESCE(SUM(${net}) FILTER (WHERE NOT o."isFirstOrder"),0) "returningRevenue",
             COUNT(DISTINCT e."orderId") FILTER (WHERE e.returns > 0)::int "refundedOrders"
        FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
       WHERE NOT o.test AND e."happenedAt" >= ${b.gte} AND e."happenedAt" < ${b.lt} ${ch} ${group}`,
    prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT ${k} k, COUNT(*) FILTER (WHERE "totalSales" > 0)::int "paidOrders",
             COALESCE(SUM(cogs) FILTER (WHERE "cancelledAt" IS NULL),0) cogs,
             COUNT(*) FILTER (WHERE "cancelledAt" IS NULL AND (cogs IS NULL OR "uncostedLines" > 0) AND "netSales" > 0)::int "uncostedOrders",
             COALESCE(SUM("netSales") FILTER (WHERE "cancelledAt" IS NULL AND (cogs IS NULL OR "uncostedLines" > 0)),0) "uncostedSales",
             COALESCE(SUM(COALESCE("shippingCost",0) + COALESCE(a.amount,0)) FILTER (WHERE "cancelledAt" IS NULL),0) "shippingCost",
             COALESCE(SUM(a.amount) FILTER (WHERE "cancelledAt" IS NULL),0) "carrierAdjustment",
             COALESCE(SUM("paymentFees") FILTER (WHERE "cancelledAt" IS NULL),0) "paymentFees",
             COALESCE(SUM("channelFees") FILTER (WHERE "cancelledAt" IS NULL),0) "channelFees",
             COUNT(DISTINCT "customerId") FILTER (WHERE "isFirstOrder")::int "newCustomers",
             COUNT(DISTINCT "customerId") FILTER (WHERE NOT "isFirstOrder")::int "returningCustomers",
             COUNT(DISTINCT "customerId")::int customers,
             COUNT(*) FILTER (WHERE "cancelledAt" IS NOT NULL)::int cancelled
        FROM "Order" o LEFT JOIN "ShippingAdjustment" a ON a."orderId" = o.id
       WHERE NOT test AND "processedAt" >= ${b.gte} AND "processedAt" < ${b.lt} ${ch} ${group}`,
  ]);
  const out = new Map<string, StoreAgg>();
  for (const row of [...sales, ...orders]) {
    const at = String(row.k), o = out.get(at) ?? ({ ...NO_SALES } as StoreAgg);
    for (const [f, v] of Object.entries(row)) if (f !== "k") (o as Record<string, number>)[f] = n(v);
    out.set(at, o);
  }
  return out;
}

/** Store figures per day, or with `by` "hour" per hour of the day in store time (day keys "00" to "23"; meant for a one-day range). */
export async function dailyStore(r: Range, channels: string[], by: "day" | "hour" = "day") {
  const b = utcBounds(r);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const pattern = by === "hour" ? "HH24" : "YYYY-MM-DD";
  const day = (col: Prisma.Sql) => Prisma.sql`to_char((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, ${pattern})`;
  const [sales, costs] = await Promise.all([
    prisma.$queryRaw<{ day: string; orders: number; net: unknown; total: unknown; shipch: unknown; gross: unknown; disc: unknown; ret: unknown; units: number; newrev: unknown; retrev: unknown }[]>`
      SELECT ${day(Prisma.sql`e."happenedAt"`)} AS day, COUNT(*) FILTER (WHERE e.counted)::int orders,
             SUM(e.gross - e.discounts - e.returns) net, SUM(e.gross - e.discounts - e.returns + e.shipping + e.taxes + e.other) total, SUM(e.shipping) shipch,
             SUM(e.gross) gross, SUM(e.discounts) disc, SUM(e.returns) ret, COALESCE(SUM(e.units),0)::int units,
             SUM(e.gross - e.discounts - e.returns) FILTER (WHERE o."isFirstOrder") newrev, SUM(e.gross - e.discounts - e.returns) FILTER (WHERE NOT o."isFirstOrder") retrev
        FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
       WHERE NOT o.test AND e."happenedAt" >= ${b.gte} AND e."happenedAt" < ${b.lt} ${ch}
       GROUP BY 1`,
    prisma.$queryRaw<{ day: string; cogs: unknown; ship: unknown; fees: unknown; mfees: unknown; newc: number; retc: number; paid: number }[]>`
      SELECT ${day(Prisma.sql`o."processedAt"`)} AS day, SUM(COALESCE(cogs,0)) FILTER (WHERE "cancelledAt" IS NULL) cogs,
             SUM(COALESCE("shippingCost",0) + COALESCE(a.amount,0)) FILTER (WHERE "cancelledAt" IS NULL) ship, SUM(COALESCE("paymentFees",0)) FILTER (WHERE "cancelledAt" IS NULL) fees,
             SUM(COALESCE("channelFees",0)) FILTER (WHERE "cancelledAt" IS NULL) mfees,
             COUNT(*) FILTER (WHERE "isFirstOrder")::int newc, COUNT(DISTINCT "customerId") FILTER (WHERE NOT "isFirstOrder")::int retc,
             COUNT(*) FILTER (WHERE "totalSales" > 0)::int paid
        FROM "Order" o LEFT JOIN "ShippingAdjustment" a ON a."orderId" = o.id
       WHERE NOT test AND "processedAt" >= ${b.gte} AND "processedAt" < ${b.lt} ${ch}
       GROUP BY 1`,
  ]);
  const s = new Map(sales.map((x) => [x.day, x])), c = new Map(costs.map((x) => [x.day, x]));
  return (by === "hour" ? HOURS : eachDay(r.from, r.to)).map((d) => {
    const x = s.get(d), y = c.get(d);
    return {
      day: d, orders: x?.orders ?? 0, netSales: n(x?.net), totalSales: n(x?.total), shippingCharged: n(x?.shipch),
      grossSales: n(x?.gross), discounts: n(x?.disc), returns: n(x?.ret), units: x?.units ?? 0, newRevenue: n(x?.newrev), returningRevenue: n(x?.retrev),
      cogs: n(y?.cogs), shippingCost: n(y?.ship), paymentFees: n(y?.fees), channelFees: n(y?.mfees), newCustomers: y?.newc ?? 0, returningCustomers: y?.retc ?? 0, paidOrders: y?.paid ?? 0,
    };
  });
}

/** Hour keys of a day, as dailyStore(…, "hour") returns them. */
export const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));

// ------------------------------------------------------------------ ads

export type AdAgg = { platform: string; spend: number; impressions: number; clicks: number; platPurchases: number; platValue: number };

export function adAgg(r: Range): Promise<AdAgg[]> {
  return shared(`adAgg:${rangeKey(r)}`, () => adAggRun(r));
}

async function adAggRun(r: Range): Promise<AdAgg[]> {
  const cut = await dayCut(r);
  const rows = await groupCut(r, cut, (date) => prisma.adStatDaily.groupBy({
    by: ["platform"], where: { date },
    _sum: { spend: true, impressions: true, clicks: true, platPurchases: true, platValue: true },
  }), (x) => x.platform, (x, c) => adPart(c, x.platform));
  const manual = await groupCut(r, cut, (date) => prisma.manualSpend.groupBy({ by: ["channel"], where: { date }, _sum: { amount: true } }), (x) => x.channel, (_, c) => c.share);
  return [
    ...rows.map((x) => ({ platform: x.platform, spend: n(x._sum.spend), impressions: n(x._sum.impressions), clicks: n(x._sum.clicks), platPurchases: n(x._sum.platPurchases), platValue: n(x._sum.platValue) })),
    ...manual.map((x) => ({ platform: `manual:${x.channel}`, spend: n(x._sum.amount), impressions: 0, clicks: 0, platPurchases: 0, platValue: 0 })),
  ];
}

export async function dailySpend(r: Range) {
  const cut = await dayCut(r);
  const rows = await prisma.$queryRaw<{ day: string; spend: unknown }[]>`
    SELECT to_char(s.date, 'YYYY-MM-DD') AS day, SUM(s.spend * ${adWeight(cut, "s")}) spend FROM "AdStatDaily" s WHERE s.date >= ${new Date(r.from)} AND s.date <= ${new Date(r.to)} GROUP BY 1
    UNION ALL
    SELECT to_char(m.date, 'YYYY-MM-DD') AS day, SUM(m.amount * ${dayWeight(cut, "m")}) spend FROM "ManualSpend" m WHERE m.date >= ${new Date(r.from)} AND m.date <= ${new Date(r.to)} GROUP BY 1`;
  const m = new Map<string, number>();
  for (const x of rows) m.set(x.day, (m.get(x.day) ?? 0) + n(x.spend));
  return eachDay(r.from, r.to).map((day) => ({ day, spend: m.get(day) ?? 0 }));
}

// ------------------------------------------------------------------ expenses

/** Software (apps, the Shopify plan) and platform fees (Shopify Tax) are not costs of selling: they stay out of every profit figure. */
export const NOT_A_COST = ["software", "fees"];
const OVERHEAD_KINDS = ["fixed_monthly", "one_time", "pct_revenue", "per_order", "per_item"];
export const COUNTED_EXPENSES = { kind: { in: OVERHEAD_KINDS }, category: { notIn: NOT_A_COST } };

/** Custom expenses in the range: fixed monthly spread by day, one-time on its date, % of revenue, per order, per item. */
export async function expenseTotal(r: Range, channels: string[], agg: Pick<StoreAgg, "netSales" | "orders" | "units">): Promise<{ total: number; byCategory: Record<string, number> }> {
  const rules = await prisma.expenseRule.findMany({ where: COUNTED_EXPENSES });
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

/**
 * The same custom expenses, day by day, for the Home chart's net profit line: monthly costs spread evenly, one-time
 * costs on their date, % of revenue / per order / per item from that day's sales. Over a range where every rule is
 * active the whole time, the days add up to expenseTotal.
 */
export async function dailyExpenses(r: Range, channels: string[], days: { day: string; netSales: number; orders: number; units: number }[]): Promise<number[]> {
  const rules = await prisma.expenseRule.findMany({ where: COUNTED_EXPENSES });
  const out = days.map(() => 0);
  for (const e of rules) {
    if (e.channelKeys.length && !e.channelKeys.some((k) => channels.includes(k))) continue;
    const start = e.startDate.toISOString().slice(0, 10);
    const end = e.endDate ? e.endDate.toISOString().slice(0, 10) : "9999-12-31";
    const amt = Number(e.amount);
    days.forEach((d, i) => {
      if (d.day < start || d.day > end || d.day < r.from || d.day > r.to) return;
      if (e.kind === "fixed_monthly") out[i] += amt * 12 / 365;
      else if (e.kind === "one_time") out[i] += d.day === start ? amt : 0;
      else if (e.kind === "pct_revenue") out[i] += d.netSales * amt / 100;
      else if (e.kind === "per_order") out[i] += d.orders * amt;
      else if (e.kind === "per_item") out[i] += d.units * amt;
    });
  }
  return out;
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
  const rows = await groupCut(r, await dayCut(r), (date) => prisma.emailStatDaily.groupBy({ by: ["channel"], where: { date }, _sum: { recipients: true, opens: true, clicks: true, platRevenue: true, platOrders: true, unsubscribes: true } }), (x) => x.channel, (_, c) => c.share);
  const get = (c: string) => rows.find((x) => x.channel === c)?._sum;
  return {
    emailRevenue: n(get("email")?.platRevenue), smsRevenue: n(get("sms")?.platRevenue),
    emailRecipients: n(get("email")?.recipients), emailClicks: n(get("email")?.clicks), emailOpens: n(get("email")?.opens),
    smsRecipients: n(get("sms")?.recipients), smsClicks: n(get("sms")?.clicks),
  };
}

// ------------------------------------------------------------------ House attribution totals

export function attributedByChannel(r: Range, channels: string[], model: string, window: number) {
  return shared(`attr:${rangeKey(r)}:${model}:${window}:${channels.join(",")}`, () => attributedRun(r, channels, model, window));
}

function attributedRun(r: Range, channels: string[], model: string, window: number) {
  const b = utcBounds(r);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  return prisma.$queryRaw<{ channel: string; revenue: unknown; orders: unknown; newOrders: unknown; profit: unknown }[]>`
    SELECT c.channel, SUM(c.revenue) revenue, SUM(c.weight) orders, SUM(c.weight) FILTER (WHERE c."isNewCustomer") "newOrders", SUM(c.profit) profit
      FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
     WHERE c.model = ${model} AND c.window = ${window} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch}
     GROUP BY 1 ORDER BY 2 DESC`;
}

/** Net sales our model (30-day window) credits to emails and texts Klaviyo sent; other senders are left out. */
async function klaviyoCredited(r: Range, channels: string[]): Promise<number> {
  const b = utcBounds(r);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const [row] = await prisma.$queryRaw<{ revenue: unknown }[]>`
    SELECT SUM(c.revenue) revenue FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
     WHERE c.model = 'house' AND c.window = 30 AND c.channel IN ('email', 'sms') AND c.platform = 'klaviyo'
       AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch}`;
  return n(row?.revenue);
}

// ------------------------------------------------------------------ profit

export type CostParts = Pick<StoreAgg, "netSales" | "shippingCharged" | "cogs" | "shippingCost" | "paymentFees" | "channelFees">;

/** From sales to net profit, one step at a time. Every profit figure (Home, the Profit page) goes through here. */
export function profitSteps(s: CostParts, adSpend: number, expenses: number) {
  const grossProfit = s.netSales + s.shippingCharged - s.cogs;
  const cmBeforeAds = grossProfit - s.shippingCost - s.paymentFees - s.channelFees;
  const contribution = cmBeforeAds - adSpend;
  return { grossProfit, cmBeforeAds, contribution, netProfit: contribution - expenses };
}

// ------------------------------------------------------------------ summary

export type Totals = Record<string, number>;

export async function computeTotals(r: Range, channels: string[]): Promise<Totals> {
  const [s, ads, web, email] = await Promise.all([storeAgg(r, channels), adAgg(r), webAgg(r), emailAgg(r)]);
  const exp = await expenseTotal(r, channels, s);
  const spend = ads.reduce((a, x) => a + x.spend, 0);
  const byP = (p: string) => ads.find((x) => x.platform === p) ?? { spend: 0, impressions: 0, clicks: 0, platPurchases: 0, platValue: 0 };
  const { grossProfit, cmBeforeAds, contribution, netProfit } = profitSteps(s, spend, exp.total);
  // Every order has credits (our pixel's visits, else Shopify's record of the visit), so our model
  // covers the whole range, the same as the channel and attribution pages.
  const [ownAttr, klaviyo] = await Promise.all([attributedByChannel(r, channels, "house", 30), klaviyoCredited(r, channels)]);
  const t: Totals = {
    ...s, adSpend: spend, expenses: exp.total,
    aov: div(s.netSales, s.paidOrders), unitsPerOrder: div(s.units, s.orders),
    grossProfit, grossMargin: div(grossProfit, s.netSales + s.shippingCharged),
    cmBeforeAds, contribution, contributionMargin: div(contribution, s.netSales), netProfit, netMargin: div(netProfit, s.netSales),
    profitPerOrder: div(netProfit, s.orders),
    mer: div(s.netSales, spend), cac: div(spend, s.customers), ncac: div(spend, s.newCustomers), ncroas: div(s.newRevenue, spend),
    breakEvenRoas: cmBeforeAds > 0 ? div(s.netSales, cmBeforeAds) : 0,
    poas: div(cmBeforeAds, spend),
    refundRate: div(s.returns, s.grossSales), costCoverage: 1 - div(s.uncostedSales, s.netSales),
    returningRate: div(s.returningCustomers, s.customers),
    ...web,
    visitorToBuyer: div(web.buyers, web.visitors), sessionCvr: div(web.purchaseSessions, web.sessions), bounceRate: div(web.bounces, web.sessions),
    pagesPerSession: div(web.pageviews, web.sessions), avgEngagedSec: div(web.engagedMs / 1000, web.sessions),
    atcRate: div(web.atcSessions, web.sessions), checkoutRate: div(web.checkoutSessions, web.sessions), checkoutCompletion: div(web.purchaseSessions, web.checkoutSessions),
    ...email,
  };
  t.affiliateRevenue = Number(ownAttr.find((x) => x.channel === "affiliate")?.revenue ?? 0);
  t.klaviyoCredited = klaviyo;
  for (const p of ["meta", "google", "tiktok"]) {
    const a = byP(p);
    t[`${p}Spend`] = a.spend; t[`${p}Impressions`] = a.impressions; t[`${p}Clicks`] = a.clicks;
    t[`${p}Cpm`] = div(a.spend, a.impressions / 1000); t[`${p}Ctr`] = div(a.clicks, a.impressions); t[`${p}Cpc`] = div(a.spend, a.clicks);
    // Our own model (House, 30-day window).
    const own = Number(ownAttr.find((x) => x.channel === `${p}_paid`)?.revenue ?? 0);
    t[`${p}Revenue`] = own; t[`${p}Roas`] = div(own, a.spend);
    t[`${p}PlatPurchases`] = a.platPurchases; t[`${p}PlatRevenue`] = a.platValue; t[`${p}PlatRoas`] = div(a.platValue, a.spend);
  }
  return t;
}

// Wording for every card lives in lib/glossary.ts, so a number reads the same here, in its info icon and on other pages.
const CARD_LIST: Omit<CardDef, "formula">[] = [
  // Store
  { section: "Store", key: "totalSales", label: "Total sales", fmt: "money", good: "up" },
  { section: "Store", key: "netSales", label: "Net sales", fmt: "money", good: "up" },
  { section: "Store", key: "grossSales", label: "Gross sales", fmt: "money", good: "up" },
  { section: "Store", key: "orders", label: "Orders", fmt: "int", good: "up" },
  { section: "Store", key: "aov", label: "Average order (AOV)", fmt: "money", good: "up" },
  { section: "Store", key: "units", label: "Units sold", fmt: "int", good: "up" },
  { section: "Store", key: "newCustomers", label: "New customers", fmt: "int", good: "up" },
  { section: "Store", key: "returningCustomers", label: "Returning customers", fmt: "int", good: "up" },
  { section: "Store", key: "newRevenue", label: "New-customer revenue", fmt: "money", good: "up" },
  { section: "Store", key: "returningRevenue", label: "Returning revenue", fmt: "money", good: "up" },
  { section: "Store", key: "discounts", label: "Discounts", fmt: "money", good: "down" },
  { section: "Store", key: "returns", label: "Returns", fmt: "money", good: "down" },
  { section: "Store", key: "refundRate", label: "Refund rate", fmt: "pct", good: "down" },
  { section: "Store", key: "shippingCharged", label: "Shipping charged", fmt: "money", good: "neutral" },
  { section: "Store", key: "taxes", label: "Taxes", fmt: "money", good: "neutral" },
  // Profit
  { section: "Profit", key: "cogs", label: "Product cost (COGS)", fmt: "money", good: "down" },
  { section: "Profit", key: "grossProfit", label: "Gross profit", fmt: "money", good: "up" },
  { section: "Profit", key: "grossMargin", label: "Gross margin", fmt: "pct", good: "up" },
  { section: "Profit", key: "shippingCost", label: "Shipping cost", fmt: "money", good: "down" },
  { section: "Profit", key: "paymentFees", label: "Payment fees", fmt: "money", good: "down" },
  { section: "Profit", key: "channelFees", label: "Marketplace fees", fmt: "money", good: "down" },
  { section: "Profit", key: "adSpend", label: "Blended spend", fmt: "money", good: "neutral" },
  { section: "Profit", key: "contribution", label: "Profit", fmt: "money", good: "up" },
  { section: "Profit", key: "expenses", label: "Custom expenses", fmt: "money", good: "down" },
  { section: "Profit", key: "netProfit", label: "Net profit", fmt: "money", good: "up" },
  { section: "Profit", key: "netMargin", label: "Net margin", fmt: "pct", good: "up" },
  { section: "Profit", key: "profitPerOrder", label: "Net profit per order", fmt: "money", good: "up" },
  { section: "Profit", key: "costCoverage", label: "Product cost coverage", fmt: "pct", good: "up" },
  // Marketing
  { section: "Marketing", key: "mer", label: "Blended ROAS", fmt: "ratio", good: "up" },
  { section: "Marketing", key: "ncroas", label: "New-customer ROAS", fmt: "ratio", good: "up" },
  { section: "Marketing", key: "affiliateRevenue", label: "Affiliate revenue (our model)", fmt: "money", good: "up" },
  { section: "Marketing", key: "cac", label: "Ad cost per customer (CAC)", fmt: "money", good: "down" },
  { section: "Marketing", key: "ncac", label: "Ad cost per new customer", fmt: "money", good: "down" },
  { section: "Marketing", key: "poas", label: "Profit per ad dollar", fmt: "ratio", good: "up" },
  { section: "Marketing", key: "breakEvenRoas", label: "Break-even ROAS", fmt: "ratio", good: "down" },
  // Platforms
  ...(["meta", "google", "tiktok"] as const).flatMap((p) => {
    const L = { meta: "Meta", google: "Google Ads", tiktok: "TikTok" }[p];
    return [
      { section: L, key: `${p}Spend`, label: `${L} spend`, fmt: "money" as Fmt, good: "neutral" as const },
      { section: L, key: `${p}Roas`, label: `${L} ROAS (our model)`, fmt: "ratio" as Fmt, good: "up" as const },
      { section: L, key: `${p}Revenue`, label: `${L} revenue (our model)`, fmt: "money" as Fmt, good: "up" as const },
      { section: L, key: `${p}PlatRoas`, label: `${L} ROAS (platform-reported)`, fmt: "ratio" as Fmt, good: "up" as const },
      { section: L, key: `${p}PlatRevenue`, label: `${L} revenue (platform-reported)`, fmt: "money" as Fmt, good: "up" as const },
      { section: L, key: `${p}Cpm`, label: `${L} CPM`, fmt: "money" as Fmt, good: "down" as const },
      { section: L, key: `${p}Ctr`, label: `${L} CTR`, fmt: "pct" as Fmt, good: "up" as const },
      { section: L, key: `${p}Cpc`, label: `${L} CPC`, fmt: "money" as Fmt, good: "down" as const },
    ];
  }),
  // Website
  { section: "Website", key: "visitors", label: "Website visitors", fmt: "int", good: "up" },
  { section: "Website", key: "newVisitors", label: "New website visitors", fmt: "int", good: "up" },
  { section: "Website", key: "sessions", label: "Visits", fmt: "int", good: "up" },
  { section: "Website", key: "buyers", label: "Buyers", fmt: "int", good: "up" },
  { section: "Website", key: "visitorToBuyer", label: "Visitor to buyer", fmt: "pct", good: "up" },
  { section: "Website", key: "sessionCvr", label: "Visits that bought", fmt: "pct", good: "up" },
  { section: "Website", key: "atcRate", label: "Add-to-cart rate", fmt: "pct", good: "up" },
  { section: "Website", key: "checkoutRate", label: "Checkout start rate", fmt: "pct", good: "up" },
  { section: "Website", key: "checkoutCompletion", label: "Checkout completion", fmt: "pct", good: "up" },
  { section: "Website", key: "bounceRate", label: "Left after one page", fmt: "pct", good: "down" },
  { section: "Website", key: "pagesPerSession", label: "Pages per session", fmt: "num", good: "up" },
  { section: "Website", key: "avgEngagedSec", label: "Avg engaged time", fmt: "duration", good: "up" },
  // Email & SMS
  { section: "Email & SMS", key: "klaviyoCredited", label: "Klaviyo revenue (our model)", fmt: "money", good: "up" },
  { section: "Email & SMS", key: "emailRevenue", label: "Email revenue (Klaviyo-reported)", fmt: "money", good: "up" },
  { section: "Email & SMS", key: "smsRevenue", label: "SMS revenue (Klaviyo-reported)", fmt: "money", good: "up" },
  { section: "Email & SMS", key: "emailClicks", label: "Email clicks", fmt: "int", good: "up" },
  { section: "Email & SMS", key: "emailRecipients", label: "Emails delivered", fmt: "int", good: "neutral" },
];

export const CARDS: CardDef[] = CARD_LIST.map((c) => ({ ...c, formula: isTerm(c.key) ? termText(c.key) : c.label }));

export const SECTIONS = ["Store", "Profit", "Marketing", "Meta", "Google Ads", "TikTok", "Website", "Email & SMS"];
