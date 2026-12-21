// Self-correction for the hourly data checks: when a check finds a figure that doesn't match its source, the
// records behind it are read again from that source and everything derived from them is worked out again.
// Shopify is the source of truth for orders (an order Shopify no longer has is removed, as its delete webhook
// would have done); Meta for ad figures; Inventory Hub for costs.
import { prisma } from "./db";
import { applyCosts } from "./costs";
import { shopifyGql, syncOrderById } from "./integrations/shopify";
import { syncMeta } from "./integrations/meta";
import { syncGoogle } from "./integrations/google";
import { attributeOrders } from "./jobs/attribution";
import { costBook, finishOrder, removeOrder } from "./live/order";
import { STORE_TZ } from "./tz";
import { MARKETPLACES } from "./product-insights";

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Read orders again from Shopify and redo what follows (visitor link, customer, cost, credit). */
export async function reReadOrders(ids: string[], budgetMs = 6 * 60_000): Promise<{ reread: number; removed: number }> {
  const stop = Date.now() + budgetMs;
  let reread = 0, removed = 0;
  for (const id of [...new Set(ids)].slice(0, 300)) {
    if (Date.now() > stop) break;
    const m = await syncOrderById(id);
    if (m) { await finishOrder(id); reread++; } else { await removeOrder(id); removed++; }
  }
  return { reread, removed };
}

/**
 * Orders in a date range (store days) whose order count or total sales differ from Shopify's sales report, order by
 * order. Covers orders we are missing, orders Shopify no longer reports, and orders whose figures changed.
 */
export async function ordersDifferingFromShopify(from: string, to: string): Promise<string[]> {
  const d = await shopifyGql<{ shopifyqlQuery: { parseErrors: string[]; tableData: { rows: Record<string, string>[] } | null } }>(
    `query($q:String!){ shopifyqlQuery(query: $q) { parseErrors tableData { rows } } }`,
    { q: `FROM sales SHOW orders, total_sales GROUP BY order_id SINCE ${from} UNTIL ${to} ORDER BY order_id LIMIT 20000` });
  if (d.shopifyqlQuery.parseErrors?.length) throw new Error(`ShopifyQL: ${d.shopifyqlQuery.parseErrors.join("; ")}`);
  const theirs = new Map((d.shopifyqlQuery.tableData?.rows ?? []).map((r) => [String(r.order_id), { orders: Number(r.orders ?? 0), total: Number(r.total_sales ?? 0) }]));
  const ours = await prisma.$queryRaw<{ id: string; orders: number; total: unknown }[]>`
    SELECT o.id, COUNT(*) FILTER (WHERE e.counted)::int orders, SUM(e.gross - e.discounts - e.returns + e.shipping + e.taxes + e.other) total
      FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
     WHERE NOT o.test AND ((e."happenedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})::date BETWEEN ${from}::date AND ${to}::date
     GROUP BY o.id`;
  const off = new Set<string>();
  for (const o of ours) {
    const t = theirs.get(o.id);
    if (!t) { if (o.orders || Math.abs(r2(Number(o.total ?? 0))) >= 0.01) off.add(o.id); continue; }
    if (t.orders !== o.orders || Math.abs(t.total - Number(o.total ?? 0)) >= 0.01) off.add(o.id);
  }
  const mine = new Set(ours.map((o) => o.id));
  for (const [id, t] of theirs) if (!mine.has(id) && /^\d+$/.test(id) && (t.orders || Math.abs(t.total) >= 0.01)) off.add(id);
  return [...off];
}

/** Website, Shop app and other non-marketplace orders whose "Nth order for this customer" differs from the customer's order history: set it right. */
export async function fixOrderPositions(days = 30): Promise<number> {
  return prisma.$executeRaw`
    UPDATE "Order" o SET "customerOrderIndex" = x.real, "isFirstOrder" = (x.real = 1)
      FROM (SELECT o2.id, (SELECT COUNT(*) FROM "Order" p WHERE p."customerId" = o2."customerId" AND NOT p.test AND p."processedAt" <= o2."processedAt")::int AS real
              FROM "Order" o2 WHERE o2."customerId" IS NOT NULL AND NOT o2.test AND o2."channelKey" <> ALL(${MARKETPLACES}::text[])
               AND o2."processedAt" >= now() - make_interval(days => ${days}::int) AND o2."processedAt" < now() - interval '10 minutes') x
     WHERE o.id = x.id AND o."customerOrderIndex" <> x.real`;
}

/** Orders of the last few days that no channel has been credited with yet (Attribution): credit them. */
export async function creditMissingOrders(days = 8): Promise<number> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT o.id FROM "Order" o WHERE NOT o.test AND o."cancelledAt" IS NULL AND o."processedAt" >= now() - make_interval(days => ${days}::int)
       AND NOT EXISTS (SELECT 1 FROM "AttributionCredit" c WHERE c."orderId" = o.id) LIMIT 2000`;
  for (let i = 0; i < rows.length; i += 200) await attributeOrders(rows.slice(i, i + 200).map((r) => r.id));
  return rows.length;
}

/** Ad figures that differ from Meta: pull those days from Meta again. */
export async function rePullMeta(from: string, to: string) {
  return syncMeta(from, to);
}

/**
 * Bundle lines (Build a Bundle, SKU "SY-Bundle-N") stored without the items picked inside them, from the last 60 days:
 * read those orders from Shopify again so the line keeps its items and can be costed. Then a no-op.
 */
export async function fillBundleParts(budgetMs = 3 * 60_000) {
  const rows = await prisma.$queryRaw<{ orderId: string }[]>`
    SELECT DISTINCT l."orderId" FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
     WHERE l.sku ILIKE 'SY-Bundle%' AND cardinality(l.parts) = 0 AND o."processedAt" >= now() - interval '60 days' AND NOT o.test
     LIMIT 200`;
  // An order read again that still has no items on its bundle line (the app left none) is not read again.
  const KEY = "bundle_parts_tried";
  const tried = new Set(((await prisma.setting.findUnique({ where: { key: KEY } }))?.value ?? []) as string[]);
  const ids = rows.map((x) => x.orderId).filter((id) => !tried.has(id));
  if (!ids.length) return { bundleOrders: 0 };
  const r = await reReadOrders(ids, budgetMs);
  const value = [...tried, ...ids].slice(-2000);
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  return { bundleOrders: ids.length, ...r };
}

/** Google keeps restating a few impressions or clicks on older days; pull those days from Google again. */
export async function rePullGoogle(from: string, to: string) {
  return syncGoogle(from, to);
}

/** Order costs that differ from Inventory Hub: work the costs out again from the hub's current costs. */
export async function reCostOrders(fromDay: string) {
  return applyCosts({ processedAt: { gte: new Date(`${fromDay}T00:00:00Z`) } }, { book: await costBook() });
}
