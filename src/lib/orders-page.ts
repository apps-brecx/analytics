import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { utcBounds, type Range } from "./tz";
import { MARKETING_CHANNELS } from "./channels";
import { orderSearches } from "./site/visit-search";
import type { Model } from "./attribution";
import type { OrderRow } from "./order-list";
import { lineMatch, type ProductKey } from "./records";

const n = (v: unknown) => Number(v ?? 0);
const cents = (v: number) => Math.round(v * 100) / 100;
/** The most orders one page loads (a quarter of website orders is a few thousand). */
export const ORDERS_PAGE_LIMIT = 5000;

/**
 * Orders placed in these dates and sales channels, with their lines, for the Orders page. An order is listed when
 * Shopify counts it as an order on a day in the range (its "counted" ledger row), so the count matches Home and
 * Shopify. Its money is its own ledger rows dated in the range (the sale, and any edit or refund in the same dates),
 * the way Home sums them. Customer names only when `names` (people who may see shopper details).
 */
export async function ordersForPage(r: Range, channels: string[], model: Model, window: number, names: boolean, opts: {
  /** Only orders with this product; its lines get `focus`, and each order gets when the same customer last bought it. */
  product?: ProductKey;
  limit?: number;
  /** Also say what each buyer searched on Google before the order. */
  searches?: boolean;
} = {}): Promise<{ rows: OrderRow[]; codes: string[]; capped: boolean }> {
  if (!channels.length) return { rows: [], codes: [], capped: false };
  const b = utcBounds(r);
  const limit = opts.limit ?? ORDERS_PAGE_LIMIT;
  const key = opts.product;
  // The customer's earlier orders with this product (same sales channels, not cancelled): how many, and the latest one's date.
  const before = key ? Prisma.sql`,
           (SELECT COUNT(DISTINCT p.id) FROM "Order" p JOIN "OrderLine" x ON x."orderId" = p.id
             WHERE o."customerId" IS NOT NULL AND p."customerId" = o."customerId" AND p."processedAt" < o."processedAt" AND p."cancelledAt" IS NULL AND NOT p.test
               AND p."channelKey" IN (${Prisma.join(channels)}) AND ${lineMatch(key, "x")})::int "timesBefore",
           (SELECT MAX(p."processedAt") FROM "Order" p JOIN "OrderLine" x ON x."orderId" = p.id
             WHERE o."customerId" IS NOT NULL AND p."customerId" = o."customerId" AND p."processedAt" < o."processedAt" AND p."cancelledAt" IS NULL AND NOT p.test
               AND p."channelKey" IN (${Prisma.join(channels)}) AND ${lineMatch(key, "x")}) "lastBefore"` : Prisma.empty;
  const only = key ? Prisma.sql`AND EXISTS (SELECT 1 FROM "OrderLine" l WHERE l."orderId" = o.id AND ${lineMatch(key)})` : Prisma.empty;
  const head = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT o.id, o.name, o."processedAt", o."channelKey", o."channelName", o."customerId", o."customerOrderIndex", o."isFirstOrder", o.province,
           o."discountCodes", o."shipPromos", o."cancelledAt", o."shippingCost", o."fulfillmentStatus",
           ${names ? Prisma.sql`NULLIF(TRIM(CONCAT(cu."firstName", ' ', cu."lastName")), '')` : Prisma.sql`NULL::text`} "customerName",
           s.gross, s.discounts, s.returns, s.shipping, s.taxes, s.other, s.units,
           (SELECT c.channel FROM "AttributionCredit" c WHERE c."orderId" = o.id AND c.model = ${model} AND c.window = ${window}
             ORDER BY c.weight DESC, c.channel LIMIT 1) source${before}
      FROM "Order" o
      LEFT JOIN "Customer" cu ON cu.id = o."customerId"
      JOIN LATERAL (
        SELECT SUM(e.gross) gross, SUM(e.discounts) discounts, SUM(e.returns) returns, SUM(e.shipping) shipping, SUM(e.taxes) taxes, SUM(e.other) other, SUM(e.units) units
          FROM "SaleEntry" e WHERE e."orderId" = o.id AND e."happenedAt" >= ${b.gte} AND e."happenedAt" < ${b.lt}
      ) s ON true
     WHERE NOT o.test AND o."channelKey" IN (${Prisma.join(channels)})
       AND EXISTS (SELECT 1 FROM "SaleEntry" e WHERE e."orderId" = o.id AND e.counted AND e."happenedAt" >= ${b.gte} AND e."happenedAt" < ${b.lt}) ${only}
     ORDER BY o."processedAt" DESC
     LIMIT ${limit + 1}`;
  const capped = head.length > limit;
  const orders = head.slice(0, limit);
  const ids = orders.map((o) => String(o.id));
  const lines = ids.length ? await prisma.orderLine.findMany({
    where: { orderId: { in: ids } },
    select: { id: true, orderId: true, productId: true, sku: true, title: true, variant: true, quantity: true, price: true, discount: true, compareAt: true, promos: true },
    orderBy: { id: "asc" },
  }) : [];
  // Each line's units and net sales in these dates from the sales ledger (what Home, Products and Shopify count).
  const sold = ids.length ? await prisma.$queryRaw<{ lineId: string; q: number; net: unknown }[]>`
    SELECT "lineId", SUM(quantity)::int q, SUM(gross - discounts - returns) net FROM "SaleLine"
     WHERE "orderId" IN (${Prisma.join(ids)}) AND "happenedAt" >= ${b.gte} AND "happenedAt" < ${b.lt}
     GROUP BY "lineId"` : [];
  const soldBy = new Map(sold.map((x) => [x.lineId, x]));
  const searched = opts.searches ? await orderSearches(ids) : null;
  const byOrder = new Map<string, typeof lines>();
  for (const l of lines) { const a = byOrder.get(l.orderId) ?? []; a.push(l); byOrder.set(l.orderId, a); }

  const codes = new Set<string>();
  const rows: OrderRow[] = orders.map((o) => {
    const id = String(o.id);
    for (const c of (o.discountCodes as string[]) ?? []) codes.add(c);
    const gross = n(o.gross), discounts = n(o.discounts), returns = n(o.returns);
    const net = cents(gross - discounts - returns);
    const src = (o.source as string) ?? null;
    const codeSet = new Set(((o.discountCodes as string[]) ?? []).map((c) => c.toLowerCase()));
    const ls = (byOrder.get(id) ?? []).map((l) => {
      const promos = l.promos.length ? l.promos : [];
      for (const p of promos) if (codeSet.has(p.toLowerCase())) codes.add(p);
      return {
        key: l.id, productId: l.productId, title: l.title, variant: l.variant && l.variant !== "Default Title" ? l.variant : null,
        qty: l.quantity, price: n(l.price), paid: cents(n(l.price) * l.quantity - n(l.discount)), compareAt: l.compareAt == null ? null : n(l.compareAt), promos,
        sold: soldBy.get(l.id)?.q ?? 0, net: cents(n(soldBy.get(l.id)?.net)),
        ...(key ? { focus: isProduct(key, l) } : {}),
      };
    });
    return {
      id, name: String(o.name), at: (o.processedAt as Date).toISOString(), channel: String(o.channelKey), channelName: String(o.channelName),
      customerId: (o.customerId as string) ?? null, customerName: (o.customerName as string) ?? null,
      nth: n(o.customerOrderIndex) || 1, isNew: Boolean(o.isFirstOrder), state: (o.province as string) ?? null,
      source: src, sourceLabel: src ? (MARKETING_CHANNELS as Record<string, { label: string }>)[src]?.label ?? src : null,
      gross, discounts, net, shipping: n(o.shipping), taxes: n(o.taxes), total: cents(net + n(o.shipping) + n(o.taxes) + n(o.other)),
      returns, cancelled: o.cancelledAt != null,
      shippingCost: o.shippingCost == null ? null : n(o.shippingCost), shipped: o.fulfillmentStatus === "FULFILLED",
      ...(searched ? { searches: (searched.get(id) ?? []).map((x) => ({ paid: x.paid, at: x.at, exact: x.exact, terms: x.terms.slice(0, 5), keyword: x.keyword })) } : {}),
      units: n(o.units), orderPromos: (o.shipPromos as string[]) ?? [], lines: ls,
      ...(key ? { timesBefore: n(o.timesBefore), lastBefore: o.lastBefore ? (o.lastBefore as Date).toISOString() : null } : {}),
    };
  });
  return { rows, codes: [...codes], capped };
}

/** The same test as lineMatch (records.ts), for a line already loaded. */
function isProduct(key: ProductKey, l: { productId: string | null; sku: string | null; title: string }): boolean {
  if ("productId" in key) return l.productId === key.productId;
  if ("sku" in key) return (l.sku ?? "").toLowerCase() === key.sku.toLowerCase();
  return l.title === key.title;
}
