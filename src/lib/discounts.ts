// The Discounts page's data: what each code and promotion took off, from Shopify's sales ledger (the same rows Home
// adds up), split by the promotion names Shopify puts on every order line.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { byBuyer, byPromo, type DiscountOrder } from "./discount-math";
import { utcBounds, type Range } from "./tz";

const n = (v: unknown) => Number(v ?? 0);

async function discountOrders(r: Range, channels: string[]): Promise<DiscountOrder[]> {
  if (!channels.length) return [];
  const b = utcBounds(r), ch = Prisma.sql`o."channelKey" IN (${Prisma.join(channels)})`;
  const [orders, lines] = await Promise.all([
    prisma.$queryRaw<{ id: string; isNew: boolean; counted: boolean; paid: boolean; gross: unknown; discounts: unknown; net: unknown; codes: string[]; ship: string[] }[]>`
      WITH e AS (SELECT "orderId", BOOL_OR(counted) counted, SUM(gross) gross, SUM(discounts) discounts, SUM(gross - discounts - returns) net
                   FROM "SaleEntry" WHERE "happenedAt" >= ${b.gte} AND "happenedAt" < ${b.lt} GROUP BY 1)
      SELECT o.id, o."isFirstOrder" "isNew", COALESCE(e.counted, false) counted, (o."totalSales" > 0 AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt}) paid,
             COALESCE(e.gross, 0) gross, COALESCE(e.discounts, 0) discounts, COALESCE(e.net, 0) net, o."discountCodes" codes, o."shipPromos" ship
        FROM "Order" o LEFT JOIN e ON e."orderId" = o.id
       WHERE NOT o.test AND ${ch} AND (e."orderId" IS NOT NULL OR (o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt}))`,
    prisma.$queryRaw<{ orderId: string; discount: unknown; promos: string[]; amounts: unknown[] }[]>`
      SELECT s."orderId", s.discount, COALESCE(l.promos, ARRAY[]::text[]) promos, COALESCE(l."promoAmounts", ARRAY[]::numeric[])::float8[] amounts
        FROM (SELECT "orderId", "lineId", SUM(discounts) discount FROM "SaleLine" WHERE "happenedAt" >= ${b.gte} AND "happenedAt" < ${b.lt}
               GROUP BY 1, 2 HAVING SUM(discounts) <> 0) s
        JOIN "Order" o ON o.id = s."orderId" LEFT JOIN "OrderLine" l ON l.id = s."lineId"
       WHERE NOT o.test AND ${ch}`,
  ]);
  const by = new Map<string, DiscountOrder["lines"]>();
  for (const l of lines) by.set(l.orderId, [...(by.get(l.orderId) ?? []), { discount: n(l.discount), promos: l.promos, amounts: l.amounts.map(n) }]);
  return orders.map((o) => ({ id: o.id, isNew: o.isNew, counted: o.counted, paid: o.paid, gross: n(o.gross), discounts: n(o.discounts), net: n(o.net), codes: o.codes, shipPromos: o.ship, lines: by.get(o.id) ?? [] }));
}

export async function discountReport(r: Range, channels: string[]) {
  const orders = await discountOrders(r, channels);
  return { ...byPromo(orders), buyers: byBuyer(orders) };
}
