// Keeps the search index (SearchDoc) up to date. Every write is one INSERT ... SELECT per batch,
// so the database does the work and nothing large passes through the web service.
//
// - An order is re-indexed the moment the live sync finishes it (finishOrder).
// - Every few minutes the scheduler re-indexes the last two days of orders plus the next slice of
//   all orders (so bulk loads that bypass the live path, like a full re-read, are picked up within hours),
//   and rebuilds the small kinds (products, ads, email, discount codes) outright.
// - Order, customer and product rows are only rewritten when something in them changed: rewriting tens of
//   thousands of identical rows every few minutes kept the database busy and pushed the report data out of
//   its memory. (Ads, email and codes still touch every row, because their clean-up goes by "updatedAt".)
import { Prisma } from "@prisma/client";
import { prisma } from "./db";

const ORDER_SLICE = 4000;
const CUSTOMER_SLICE = 8000;

/** Short statements only: a slow one is cut off instead of holding the database. */
async function run(sql: Prisma.Sql, timeoutMs = 20_000) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${Math.round(timeoutMs)}`);
    return tx.$executeRaw(sql);
  }, { timeout: timeoutMs + 5000 });
}

const ORDER_DOC = (where: Prisma.Sql) => Prisma.sql`
  INSERT INTO "SearchDoc" (kind, key, title, sub, extra, flag, at, amount, n, words, keys, sort, private, "updatedAt")
  SELECT 'order', o.id, o.name, o."channelName",
         COALESCE(NULLIF(trim(concat_ws(' ', c."firstName", c."lastName")), ''), o.email, c.email),
         CASE WHEN o."cancelledAt" IS NOT NULL THEN 'Cancelled' WHEN o.test THEN 'Test'
              WHEN o."refundPending" > 0 THEN 'Refund pending' WHEN o."refundedAmount" > 0 THEN 'Refunded'
              WHEN o."paidAmount" IS NULL AND o.returns > 0 THEN 'Refunded' END,
         o."processedAt", COALESCE(o."paidAmount", o."totalSales"), o.units,
         lower(concat_ws(' ', o.name, c."firstName", c."lastName", COALESCE(o.email, c.email), c.phone, array_to_string(o."discountCodes", ' '), array_to_string(o.tags, ' '))),
         array_remove(
           ARRAY[lower(ltrim(o.name, '#')), o.id, lower(o."checkoutToken"), o."emailHash", lower(COALESCE(o.email, c.email))]
           || COALESCE((SELECT array_agg(lower(c)) FROM unnest(o."discountCodes") c), '{}')
           || COALESCE((SELECT array_agg(lower(g)) FROM unnest(o.tags) g), '{}')
           || COALESCE((SELECT array_agg(x) FROM (SELECT lower(l.tracking) x FROM "ShippingLabel" l WHERE l."orderId" = o.id AND l.tracking IS NOT NULL
                                                  UNION SELECT l."veeqoOrderId" FROM "ShippingLabel" l WHERE l."orderId" = o.id) t), '{}'),
           NULL),
         extract(epoch FROM o."processedAt"), true, now()
    FROM "Order" o LEFT JOIN "Customer" c ON c.id = o."customerId" WHERE ${where}
  ON CONFLICT (kind, key) DO UPDATE SET title = EXCLUDED.title, sub = EXCLUDED.sub, extra = EXCLUDED.extra, flag = EXCLUDED.flag, at = EXCLUDED.at, amount = EXCLUDED.amount,
    n = EXCLUDED.n, words = EXCLUDED.words, keys = EXCLUDED.keys, sort = EXCLUDED.sort, "updatedAt" = now()
  WHERE ("SearchDoc".title, "SearchDoc".sub, "SearchDoc".extra, "SearchDoc".flag, "SearchDoc".at, "SearchDoc".amount, "SearchDoc".n, "SearchDoc".words, "SearchDoc".keys, "SearchDoc".sort) IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.sub, EXCLUDED.extra, EXCLUDED.flag, EXCLUDED.at, EXCLUDED.amount, EXCLUDED.n, EXCLUDED.words, EXCLUDED.keys, EXCLUDED.sort)`;

/** One row per customer: name, email and phone (signed-in browsers only), orders and spend. */
const CUSTOMER_DOC = (where: Prisma.Sql) => Prisma.sql`
  INSERT INTO "SearchDoc" (kind, key, title, sub, at, amount, n, words, keys, sort, private, "updatedAt")
  SELECT 'customer', c.id,
         COALESCE(NULLIF(trim(concat_ws(' ', c."firstName", c."lastName")), ''), c.email, 'Customer ' || c.id),
         concat_ws(' · ', CASE WHEN NULLIF(trim(concat_ws(' ', c."firstName", c."lastName")), '') IS NOT NULL THEN c.email END, c.phone),
         c."lastOrderAt", c."totalSpent", c."ordersCount",
         lower(concat_ws(' ', c."firstName", c."lastName", c.email, c.phone)),
         array_remove(ARRAY[c.id, c."emailHash", lower(c.email), NULLIF(regexp_replace(COALESCE(c.phone, ''), '[^0-9]', '', 'g'), '')], NULL),
         COALESCE(extract(epoch FROM c."lastOrderAt"), 0), true, now()
    FROM "Customer" c WHERE ${where}
  ON CONFLICT (kind, key) DO UPDATE SET title = EXCLUDED.title, sub = EXCLUDED.sub, at = EXCLUDED.at, amount = EXCLUDED.amount,
    n = EXCLUDED.n, words = EXCLUDED.words, keys = EXCLUDED.keys, sort = EXCLUDED.sort, "updatedAt" = now()
  WHERE ("SearchDoc".title, "SearchDoc".sub, "SearchDoc".at, "SearchDoc".amount, "SearchDoc".n, "SearchDoc".words, "SearchDoc".keys, "SearchDoc".sort) IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.sub, EXCLUDED.at, EXCLUDED.amount, EXCLUDED.n, EXCLUDED.words, EXCLUDED.keys, EXCLUDED.sort)`;

/** Re-index some customers now (after their contact details or orders change). */
export async function indexCustomers(ids: string[]) {
  if (!ids.length) return 0;
  return run(CUSTOMER_DOC(Prisma.sql`c.id IN (${Prisma.join(ids)})`));
}

/** Re-index some orders now (after the live sync stores them). Deleted orders lose their row. */
export async function indexOrders(ids: string[]) {
  if (!ids.length) return 0;
  const n = await run(ORDER_DOC(Prisma.sql`o.id IN (${Prisma.join(ids)})`));
  await prisma.$executeRaw`DELETE FROM "SearchDoc" d WHERE d.kind = 'order' AND d.key IN (${Prisma.join(ids)}) AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o.id = d.key)`;
  return n;
}

async function setting<T>(key: string): Promise<T | null> {
  return ((await prisma.setting.findUnique({ where: { key } }))?.value as T) ?? null;
}
const save = (key: string, value: Prisma.InputJsonValue) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });

/** Products (one row each, with every SKU), plus SKUs sold that are not in the catalogue any more. */
async function indexProducts(withSold: boolean) {
  const a = await run(Prisma.sql`
    INSERT INTO "SearchDoc" (kind, key, title, sub, extra, flag, amount, n, words, keys, sort, private, "updatedAt")
    SELECT 'product', p.id, p.title, p."productType", string_agg(v.sku, ' ' ORDER BY v.id),
           CASE WHEN p.status IS NOT NULL AND p.status <> 'ACTIVE' THEN initcap(lower(p.status)) END,
           MIN(v.price), SUM(v.inventory)::int,
           lower(concat_ws(' ', p.title, p.handle, p."productType", p.vendor, string_agg(v.sku, ' '))),
           array_remove(ARRAY[p.id] || COALESCE(array_agg(lower(v.sku)) FILTER (WHERE v.sku IS NOT NULL), '{}') || COALESCE(array_agg(v.id) FILTER (WHERE v.id IS NOT NULL), '{}'), NULL),
           CASE WHEN p.status = 'ACTIVE' THEN 1 ELSE 0 END, false, now()
      FROM "Product" p LEFT JOIN "Variant" v ON v."productId" = p.id GROUP BY p.id
    ON CONFLICT (kind, key) DO UPDATE SET title = EXCLUDED.title, sub = EXCLUDED.sub, extra = EXCLUDED.extra, flag = EXCLUDED.flag, amount = EXCLUDED.amount,
      n = EXCLUDED.n, words = EXCLUDED.words, keys = EXCLUDED.keys, sort = EXCLUDED.sort, "updatedAt" = now()
    WHERE ("SearchDoc".title, "SearchDoc".sub, "SearchDoc".extra, "SearchDoc".flag, "SearchDoc".amount, "SearchDoc".n, "SearchDoc".words, "SearchDoc".keys, "SearchDoc".sort) IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.sub, EXCLUDED.extra, EXCLUDED.flag, EXCLUDED.amount, EXCLUDED.n, EXCLUDED.words, EXCLUDED.keys, EXCLUDED.sort)`);
  await prisma.$executeRaw`DELETE FROM "SearchDoc" d WHERE d.kind = 'product' AND d.key NOT LIKE 'sold:%' AND NOT EXISTS (SELECT 1 FROM "Product" p WHERE p.id = d.key)`;
  let b = 0;
  if (withSold) {
    const started = new Date();
    b = await run(Prisma.sql`
      INSERT INTO "SearchDoc" (kind, key, title, extra, flag, at, n, words, keys, sort, private, "updatedAt")
      SELECT 'product', 'sold:' || COALESCE(lower(l.sku), lower(l.title)), MAX(l.title), MAX(l.sku), 'Not in catalogue', MAX(l."processedAt"), COUNT(*)::int,
             lower(concat_ws(' ', MAX(l.title), MAX(l.sku))), array_remove(ARRAY[lower(MAX(l.sku))], NULL), -1, false, now()
        FROM (SELECT ol.sku, ol.title, o."processedAt" FROM "OrderLine" ol JOIN "Order" o ON o.id = ol."orderId"
               WHERE ol.price > 0 AND (ol."productId" IS NULL OR NOT EXISTS (SELECT 1 FROM "Product" p WHERE p.id = ol."productId"))
                 AND NOT EXISTS (SELECT 1 FROM "Variant" v WHERE lower(v.sku) = lower(ol.sku))) l
       GROUP BY COALESCE(lower(l.sku), lower(l.title))
      ON CONFLICT (kind, key) DO UPDATE SET title = EXCLUDED.title, extra = EXCLUDED.extra, at = EXCLUDED.at, n = EXCLUDED.n, words = EXCLUDED.words, keys = EXCLUDED.keys, "updatedAt" = now()`, 60_000);
    await prisma.$executeRaw`DELETE FROM "SearchDoc" WHERE kind = 'product' AND key LIKE 'sold:%' AND "updatedAt" < ${started}`;
  }
  return a + b;
}

/** Campaigns, ad sets and ads, with spend over the last 30 days for ordering. */
async function indexAds() {
  const started = new Date();
  const n = await run(Prisma.sql`
    WITH s AS (
      SELECT platform, "campaignId", "adsetId", "adId", SUM(spend) spend FROM "AdStatDaily" WHERE date >= CURRENT_DATE - 30 GROUP BY 1, 2, 3, 4
    ), c AS (SELECT platform, "campaignId" id, SUM(spend) spend FROM s GROUP BY 1, 2),
       a AS (SELECT platform, "adsetId" id, SUM(spend) spend FROM s WHERE "adsetId" IS NOT NULL GROUP BY 1, 2),
       d AS (SELECT platform, "adId" id, SUM(spend) spend FROM s WHERE "adId" IS NOT NULL GROUP BY 1, 2)
    INSERT INTO "SearchDoc" (kind, key, title, sub, extra, flag, amount, words, keys, sort, private, "updatedAt")
    SELECT 'ad', e.id, e.name, e.platform || '|' || e.level, p.name, e.status, sp.spend,
           lower(e.name), ARRAY[lower(e."externalId"), lower(e.id)], COALESCE(sp.spend, 0)::float8, false, now()
      FROM "AdEntity" e
      LEFT JOIN "AdEntity" p ON e.level <> 'campaign' AND p.platform = e.platform AND p.level = 'campaign' AND p."externalId" = e."campaignId"
      LEFT JOIN LATERAL (
        SELECT spend FROM c WHERE e.level = 'campaign' AND c.platform = e.platform AND c.id = e."externalId"
        UNION ALL SELECT spend FROM a WHERE e.level = 'adset' AND a.platform = e.platform AND a.id = e."externalId"
        UNION ALL SELECT spend FROM d WHERE e.level = 'ad' AND d.platform = e.platform AND d.id = e."externalId" LIMIT 1) sp ON true
    ON CONFLICT (kind, key) DO UPDATE SET title = EXCLUDED.title, sub = EXCLUDED.sub, extra = EXCLUDED.extra, flag = EXCLUDED.flag, amount = EXCLUDED.amount,
      words = EXCLUDED.words, keys = EXCLUDED.keys, sort = EXCLUDED.sort, "updatedAt" = now()`);
  await prisma.$executeRaw`DELETE FROM "SearchDoc" WHERE kind = 'ad' AND "updatedAt" < ${started}`;
  return n;
}

/** Klaviyo campaigns and flows, and discount codes (from the orders that used them). */
async function indexEmailAndCodes() {
  const started = new Date();
  const e = await run(Prisma.sql`
    INSERT INTO "SearchDoc" (kind, key, title, sub, at, amount, n, words, keys, sort, private, "updatedAt")
    SELECT 'email', kind || ':' || "externalId", MAX(name), MAX(channel) || '|' || kind, MAX(date), SUM("platRevenue"), SUM(recipients)::int,
           lower(MAX(name)), ARRAY[lower("externalId")], extract(epoch FROM MAX(date)), false, now()
      FROM "EmailStatDaily" WHERE kind <> 'total' GROUP BY kind, "externalId"
    ON CONFLICT (kind, key) DO UPDATE SET title = EXCLUDED.title, sub = EXCLUDED.sub, at = EXCLUDED.at, amount = EXCLUDED.amount, n = EXCLUDED.n,
      words = EXCLUDED.words, keys = EXCLUDED.keys, sort = EXCLUDED.sort, "updatedAt" = now()`);
  const c = await run(Prisma.sql`
    INSERT INTO "SearchDoc" (kind, key, title, at, amount, n, extra, words, keys, sort, private, "updatedAt")
    SELECT 'code', upper(c), upper(c), MAX(o."processedAt"), SUM(o.discounts), COUNT(*)::int, SUM(o."netSales")::text,
           lower(c), ARRAY[lower(c)], COUNT(*)::float8, true, now()
      FROM "Order" o, unnest(o."discountCodes") c WHERE o."cancelledAt" IS NULL AND NOT o.test GROUP BY upper(c), lower(c)
    ON CONFLICT (kind, key) DO UPDATE SET at = EXCLUDED.at, amount = EXCLUDED.amount, n = EXCLUDED.n, extra = EXCLUDED.extra, sort = EXCLUDED.sort, "updatedAt" = now()`, 60_000);
  await prisma.$executeRaw`DELETE FROM "SearchDoc" WHERE kind IN ('email', 'code') AND "updatedAt" < ${started}`;
  return e + c;
}

/**
 * One pass of upkeep. The first passes after a deploy work through every order in slices (the box
 * falls back to direct lookups until that is done); after that each pass re-indexes recent orders and
 * the next slice of older ones, and rebuilds the small kinds.
 */
export async function searchIndexPass(opts: { budgetMs?: number } = {}) {
  const t0 = Date.now(), budget = opts.budgetMs ?? 45_000;
  const out: Record<string, number | string> = {};
  out.recent = await run(ORDER_DOC(Prisma.sql`o."processedAt" >= now() - interval '2 days' OR o.id IN (SELECT r."orderId" FROM "Refund" r WHERE r."createdAt" >= now() - interval '2 days')`));
  const cur = await setting<{ after: string; full: boolean }>("search_index_cursor");
  let after = cur?.after ?? "", full = cur?.full ?? false, slices = 0;
  // Customers go the same way: every customer once, then a few slices a pass.
  const ccur = await setting<{ after: string; full: boolean }>("search_index_customers");
  let cafter = ccur?.after ?? "", cfull = ccur?.full ?? false, cslices = 0;
  do {
    const ids = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Customer" WHERE id > ${cafter} ORDER BY id LIMIT ${CUSTOMER_SLICE}`;
    if (!ids.length) { cafter = ""; cfull = true; break; }
    await run(CUSTOMER_DOC(Prisma.sql`c.id >= ${ids[0].id} AND c.id <= ${ids[ids.length - 1].id}`));
    cafter = ids[ids.length - 1].id; cslices++;
    await save("search_index_customers", { after: cafter, full: cfull });
  } while ((!cfull || cslices < 4) && Date.now() - t0 < budget / 2);
  await save("search_index_customers", { after: cafter, full: cfull });
  out.customerSlices = cslices;
  do {
    const ids = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Order" WHERE id > ${after} ORDER BY id LIMIT ${ORDER_SLICE}`;
    if (!ids.length) { after = ""; full = true; break; }
    await run(ORDER_DOC(Prisma.sql`o.id >= ${ids[0].id} AND o.id <= ${ids[ids.length - 1].id}`));
    after = ids[ids.length - 1].id; slices++;
    await save("search_index_cursor", { after, full });
    // Until the first full pass is done, keep going while time allows. After that, 8 slices a pass
    // (about 32,000 orders every 5 minutes) so corrections from re-reads reach search within the half hour.
  } while ((!full || slices < 8) && Date.now() - t0 < budget);
  await save("search_index_cursor", { after, full });
  out.orderSlices = slices;
  const last = await setting<{ at: string }>("search_index_sold");
  const sold = !last || Date.now() - new Date(last.at).getTime() > 3_600_000;
  out.products = await indexProducts(sold);
  if (sold) await save("search_index_sold", { at: new Date().toISOString() });
  out.ads = await indexAds();
  out.emailAndCodes = await indexEmailAndCodes();
  out.ready = full && cfull ? "yes" : `orders ${full ? "done" : `up to id ${after}`}, customers ${cfull ? "done" : `up to id ${cafter}`}`;
  return out;
}

/** True once every order has been indexed at least once. Until then search reads the tables directly. */
export async function searchIndexReady() {
  return Boolean((await setting<{ full: boolean }>("search_index_cursor"))?.full);
}

/** True once every customer has a row. Until then customers are looked up directly. */
export async function searchCustomersReady() {
  return Boolean((await setting<{ full: boolean }>("search_index_customers"))?.full);
}
