// Product performance: sales, profit, new-customer pull, repeat rate,
// on-site interest and what sells together.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { utcBounds, type Range } from "./tz";

const n = (v: unknown) => (v == null ? 0 : Number(v));
const ch = (channels: string[]) => (channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`);

export type ProductRow = {
  key: string; title: string; sku: string | null; orders: number; units: number; revenue: number; gross: number; discounts: number; returns: number; cogs: number; uncosted: number;
  newOrders: number; customers: number; repeatCustomers: number; views: number; atc: number; inventory: number | null;
};

export async function productTable(range: Range, channels: string[]): Promise<ProductRow[]> {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH l AS (
      -- Shopify's per-product sales lines, dated when they happened (a return counts on the refund day),
      -- the same data Shopify's sales-by-product report is built from.
      SELECT COALESCE(l."productId", lower(l.sku), l.title) key, MAX(l.title) title, MAX(l.sku) sku, o.id oid, o."customerId", o."isFirstOrder",
             SUM(s.quantity) units, SUM(s.gross - s.discounts - s.returns) revenue, SUM(s.gross) gross, SUM(s.discounts) discounts, SUM(s.returns) returns,
             BOOL_OR(s.kind = 'order' AND s.quantity > 0) sold,
             -- a return gives the cost back only for units that went back to stock or never shipped
             SUM(l."unitCost" * CASE WHEN s.quantity >= 0 THEN s.quantity ELSE GREATEST(s.quantity, COALESCE(l."costQuantity", l.quantity) - l.quantity) END) cogs, COUNT(*) FILTER (WHERE l."unitCost" IS NULL AND l.price > 0 AND s.quantity > 0) uncosted
        FROM "SaleLine" s JOIN "OrderLine" l ON l.id = s."lineId" JOIN "Order" o ON o.id = s."orderId"
       WHERE s."happenedAt" >= ${b.gte} AND s."happenedAt" < ${b.lt} AND NOT o.test ${ch(channels)}
       GROUP BY 1, o.id, o."customerId", o."isFirstOrder"
    ), c AS (
      -- customers who bought the product and ordered again later (any time)
      SELECT l.key, COUNT(DISTINCT l."customerId") customers,
             COUNT(DISTINCT l."customerId") FILTER (WHERE EXISTS (SELECT 1 FROM "Order" o2 WHERE o2."customerId" = l."customerId" AND o2."customerOrderIndex" > 1 AND o2.id <> l.oid)) repeaters
        FROM l WHERE l."customerId" IS NOT NULL GROUP BY 1
    ), ev AS (
      SELECT e.props->>'productId' key, COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'product_viewed') views, COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'add_to_cart') atc
        FROM "Event" e WHERE e.ts >= ${b.gte} AND e.ts < ${b.lt} AND e.type IN ('product_viewed','add_to_cart') GROUP BY 1
    )
    SELECT l.key, COALESCE(MAX(p.title), MAX(l.title)) title, MAX(l.sku) sku, COUNT(DISTINCT l.oid) FILTER (WHERE l.sold) orders, SUM(l.units) units, SUM(l.revenue) revenue,
           SUM(l.gross) gross, SUM(l.discounts) discounts, SUM(l.returns) returns,
           COALESCE(SUM(l.cogs), 0) cogs, SUM(l.uncosted) uncosted, COUNT(DISTINCT l.oid) FILTER (WHERE l.sold AND l."isFirstOrder") "newOrders",
           MAX(c.customers) customers, MAX(c.repeaters) "repeatCustomers", MAX(ev.views) views, MAX(ev.atc) atc,
           (SELECT SUM(v.inventory) FROM "Variant" v WHERE v."productId" = l.key) inventory
      FROM l LEFT JOIN c ON c.key = l.key LEFT JOIN ev ON ev.key = l.key LEFT JOIN "Product" p ON p.id = l.key
     GROUP BY l.key ORDER BY 6 DESC LIMIT 200`;
  return rows.map((r) => ({
    key: String(r.key), title: String(r.title), sku: r.sku as string | null, orders: n(r.orders), units: n(r.units), revenue: n(r.revenue), gross: n(r.gross), discounts: n(r.discounts), returns: n(r.returns),
    cogs: n(r.cogs), uncosted: n(r.uncosted), newOrders: n(r.newOrders), customers: n(r.customers), repeatCustomers: n(r.repeatCustomers),
    views: n(r.views), atc: n(r.atc), inventory: r.inventory == null ? null : n(r.inventory),
  }));
}

/** Pairs of products bought in the same order. */
export async function boughtTogether(range: Range, channels: string[]) {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<{ a: string; b: string; orders: bigint }[]>`
    WITH l AS (
      SELECT DISTINCT o.id, l.title FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
       WHERE o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch(channels)} AND l.price > 0
    )
    SELECT x.title a, y.title b, COUNT(*) orders FROM l x JOIN l y ON x.id = y.id AND x.title < y.title
     GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 15`;
  return rows.map((r) => ({ a: r.a, b: r.b, orders: Number(r.orders) }));
}

/** Which product new customers start with, and what they buy next. */
export async function firstProducts(range: Range, channels: string[]) {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    WITH f AS (
      SELECT o.id, o."customerId", o."processedAt", l.title FROM "Order" o JOIN "OrderLine" l ON l."orderId" = o.id
       WHERE o."isFirstOrder" AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch(channels)} AND l.price > 0
    )
    SELECT f.title, COUNT(DISTINCT f."customerId") customers,
           COUNT(DISTINCT f."customerId") FILTER (WHERE EXISTS (SELECT 1 FROM "Order" o2 WHERE o2."customerId" = f."customerId" AND o2."processedAt" > f."processedAt")) returned,
           AVG((SELECT SUM(o3."netSales") FROM "Order" o3 WHERE o3."customerId" = f."customerId" AND o3."cancelledAt" IS NULL)) ltv
      FROM f GROUP BY 1 ORDER BY 2 DESC LIMIT 20`;
  return rows.map((r) => ({ title: String(r.title), customers: n(r.customers), returned: n(r.returned), ltv: n(r.ltv) }));
}
