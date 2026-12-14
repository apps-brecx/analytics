// Customers and lifetime value, from orders in the selected sales channels.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { utcBounds, STORE_TZ, type Range } from "./tz";

const n = (v: unknown) => (v == null ? 0 : Number(v));
const ch = (channels: string[]) => (channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`);

/** Each customer's orders in the selected channels, numbered 1..n by time. */
const custOrders = (channels: string[]) => Prisma.sql`
  SELECT o."customerId" cid, o.id, o."processedAt" ts, o."netSales" net, o."isFirstOrder" f,
         COALESCE(o."netSales",0) - COALESCE(o.cogs,0) - COALESCE(o."shippingCost",0) - COALESCE(o."paymentFees",0) - COALESCE(o."channelFees",0) gp,
         ROW_NUMBER() OVER (PARTITION BY o."customerId" ORDER BY o."processedAt") k,
         MIN(o."processedAt") OVER (PARTITION BY o."customerId") first
    FROM "Order" o WHERE o."customerId" IS NOT NULL AND o."cancelledAt" IS NULL AND NOT o.test ${ch(channels)}`;

export async function customerSummary(range: Range, channels: string[]) {
  const b = utcBounds(range);
  const [r] = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH co AS (${custOrders(channels)})
    SELECT COUNT(DISTINCT cid) FILTER (WHERE ts >= ${b.gte} AND ts < ${b.lt}) customers,
           COUNT(DISTINCT cid) FILTER (WHERE ts >= ${b.gte} AND ts < ${b.lt} AND k = 1) "newCustomers",
           COUNT(DISTINCT cid) FILTER (WHERE ts >= ${b.gte} AND ts < ${b.lt} AND k > 1) "returning",
           COALESCE(SUM(net) FILTER (WHERE ts >= ${b.gte} AND ts < ${b.lt} AND NOT f), 0) "returningSales",
           COALESCE(SUM(net) FILTER (WHERE ts >= ${b.gte} AND ts < ${b.lt}), 0) sales,
           COUNT(DISTINCT cid) "allCustomers", COUNT(DISTINCT cid) FILTER (WHERE k = 2) "repeatCustomers",
           COUNT(*)::float / NULLIF(COUNT(DISTINCT cid), 0) "ordersPerCustomer",
           (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (c2.ts - c1.ts)) / 86400)
              FROM co c1 JOIN co c2 ON c1.cid = c2.cid AND c1.k = 1 AND c2.k = 2) "daysTo2nd"
      FROM co`;
  // New vs returning as Shopify counts them: a customer's first order with the store on any channel is new,
  // every later one is returning (Shopify's own order index), cancelled orders included.
  const [c] = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT COUNT(DISTINCT o."customerId") customers,
           COUNT(DISTINCT o."customerId") FILTER (WHERE o."isFirstOrder") "newCustomers",
           COUNT(DISTINCT o."customerId") FILTER (WHERE NOT o."isFirstOrder") "returning"
      FROM "Order" o WHERE o."customerId" IS NOT NULL AND NOT o.test AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} ${ch(channels)}`;
  return Object.fromEntries(Object.entries({ ...r, ...c }).map(([k, v]) => [k, n(v)])) as Record<string, number>;
}

/** Average value per customer N days after first order, for customers old enough to have N days. */
export async function ltvCurve(channels: string[], profit = false) {
  const val = profit ? Prisma.sql`gp` : Prisma.sql`net`;
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH co AS (${custOrders(channels)}), c AS (
      SELECT cid, first,
             SUM(${val}) FILTER (WHERE ts < first + interval '1 day') d0, SUM(${val}) FILTER (WHERE ts < first + interval '30 days') d30,
             SUM(${val}) FILTER (WHERE ts < first + interval '60 days') d60, SUM(${val}) FILTER (WHERE ts < first + interval '90 days') d90,
             SUM(${val}) FILTER (WHERE ts < first + interval '180 days') d180, SUM(${val}) FILTER (WHERE ts < first + interval '365 days') d365
        FROM co GROUP BY cid, first
    )
    SELECT AVG(d0) d0, AVG(d30) FILTER (WHERE first < now() - interval '30 days') d30, AVG(d60) FILTER (WHERE first < now() - interval '60 days') d60,
           AVG(d90) FILTER (WHERE first < now() - interval '90 days') d90, AVG(d180) FILTER (WHERE first < now() - interval '180 days') d180,
           AVG(d365) FILTER (WHERE first < now() - interval '365 days') d365,
           COUNT(*) FILTER (WHERE first < now() - interval '365 days') n365, COUNT(*) FILTER (WHERE first < now() - interval '90 days') n90
      FROM c`;
  const r = rows[0];
  return { d0: n(r.d0), d30: n(r.d30), d60: n(r.d60), d90: n(r.d90), d180: n(r.d180), d365: n(r.d365), n365: n(r.n365), n90: n(r.n90) };
}

/** Monthly cohorts: customers by first-order month, then value or retention by month since. */
export async function cohorts(channels: string[], months = 13) {
  const rows = await prisma.$queryRaw<{ cohort: string; m: number; customers: unknown; buyers: unknown; net: unknown; size: unknown }[]>`
    WITH co AS (${custOrders(channels)}), x AS (
      SELECT cid, to_char((first AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM') cohort,
             ((EXTRACT(YEAR FROM (ts AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}) - EXTRACT(YEAR FROM (first AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})) * 12
               + EXTRACT(MONTH FROM (ts AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}) - EXTRACT(MONTH FROM (first AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}))::int m, net
        FROM co WHERE first >= now() - make_interval(months => ${months}::int)
    ), size AS (SELECT cohort, COUNT(DISTINCT cid) size FROM x GROUP BY 1)
    SELECT x.cohort, x.m, COUNT(DISTINCT x.cid) buyers, SUM(x.net) net, MAX(size.size) size, 0 customers
      FROM x JOIN size USING (cohort) GROUP BY 1, 2 ORDER BY 1, 2`.then((rs) => rs.map((r) => ({ ...r, m: Number(r.m) })));
  const out = new Map<string, { size: number; buyers: number[]; net: number[] }>();
  for (const r of rows) {
    const c = out.get(r.cohort) ?? { size: n(r.size), buyers: [], net: [] };
    c.buyers[r.m] = n(r.buyers); c.net[r.m] = n(r.net);
    out.set(r.cohort, c);
  }
  return [...out.entries()].map(([cohort, v]) => ({ cohort, ...v }));
}

export const RFM_SEGMENTS: Record<string, string> = {
  Champions: "Bought recently, often, and spend the most",
  Loyal: "Buy regularly",
  "Promising new": "First order in the last 30 days",
  "Needs a nudge": "One order, 30 to 90 days ago",
  "At risk": "Used to buy often, nothing in 90+ days",
  "One and done": "One order, over 90 days ago",
  Lost: "Nothing in over a year",
};

/** Simple recency / frequency / money buckets over all customers in the selected channels. */
export async function rfm(channels: string[]) {
  const rows = await prisma.$queryRaw<{ seg: string; customers: unknown; spent: unknown; orders: unknown; days: unknown }[]>`
    WITH co AS (${custOrders(channels)}), c AS (
      SELECT cid, COUNT(*) f, SUM(net) m, EXTRACT(EPOCH FROM (now() - MAX(ts))) / 86400 r FROM co GROUP BY cid
    ), q AS (SELECT c.*, NTILE(5) OVER (ORDER BY m) mq FROM c)
    SELECT CASE
             WHEN r > 365 THEN 'Lost'
             WHEN f >= 3 AND r <= 60 AND mq >= 4 THEN 'Champions'
             WHEN f >= 2 AND r <= 90 THEN 'Loyal'
             WHEN f >= 2 THEN 'At risk'
             WHEN r <= 30 THEN 'Promising new'
             WHEN r <= 90 THEN 'Needs a nudge'
             ELSE 'One and done' END seg,
           COUNT(*) customers, SUM(m) spent, AVG(f) orders, AVG(r) days
      FROM q GROUP BY 1`;
  return rows.map((r) => ({ seg: r.seg, customers: n(r.customers), spent: n(r.spent), orders: n(r.orders), days: n(r.days) }))
    .sort((a, b) => Object.keys(RFM_SEGMENTS).indexOf(a.seg) - Object.keys(RFM_SEGMENTS).indexOf(b.seg));
}

/** 90-day value of new customers by the channel that won them (House model credit). */
export async function ltvByChannel(channels: string[], model: string, window: number) {
  const rows = await prisma.$queryRaw<{ channel: string; customers: unknown; first: unknown; d90: unknown; repeat: unknown }[]>`
    WITH co AS (${custOrders(channels)}), c AS (
      SELECT cid, MIN(id) FILTER (WHERE k = 1) fid, SUM(net) FILTER (WHERE ts < first + interval '90 days') d90, MAX(first) first, COUNT(*) FILTER (WHERE ts < first + interval '90 days') n90
        FROM co GROUP BY cid HAVING MAX(first) < now() - interval '90 days' AND MAX(first) > now() - interval '15 months'
    )
    SELECT a.channel, SUM(a.weight) customers, SUM(a.weight * o."netSales") first, SUM(a.weight * c.d90) d90, SUM(a.weight * (c.n90 > 1)::int) "repeat"
      FROM c JOIN "AttributionCredit" a ON a."orderId" = c.fid AND a.model = ${model} AND a.window = ${window} JOIN "Order" o ON o.id = c.fid
     GROUP BY 1 ORDER BY 2 DESC`;
  return rows.map((r) => ({ channel: r.channel, customers: n(r.customers), first: n(r.first), d90: n(r.d90), repeat: n(r.repeat) }));
}
