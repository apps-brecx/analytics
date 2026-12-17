// Everything known about one record: an order, a product, a customer or an ad.
// These back the pages search results open.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { orderPayments, shopifyGql } from "./integrations/shopify";
import { AD_NAME_COLS, AD_NAME_JOIN, sessionStrips, type SessionRow, type StripEvent } from "./site/queries";
import { dayOf } from "./site/common";
import { classifyLanding, platformOf } from "./channels";
import { eachDay, utcBounds, type Range } from "./tz";

const DAY = 86_400_000;
const n = (v: unknown) => (v == null ? 0 : Number(v));
type Row = Record<string, unknown>;

const ORDER_LIST = { id: true, name: true, processedAt: true, channelName: true, units: true, netSales: true, totalSales: true, cancelledAt: true, returns: true, isFirstOrder: true, cogs: true, shippingCost: true, paymentFees: true, channelFees: true, shippingCharged: true } as const;
export type OrderListRow = Prisma.OrderGetPayload<{ select: typeof ORDER_LIST }>;

/** What is left of an order after the costs that belong to that one order. Ad spend and overheads are not per-order. */
export function orderProfit(o: { netSales: unknown; shippingCharged: unknown; cogs: unknown; shippingCost: unknown; paymentFees: unknown; channelFees?: unknown }) {
  return n(o.netSales) + n(o.shippingCharged) - n(o.cogs) - n(o.shippingCost) - n(o.paymentFees) - n(o.channelFees);
}

/** Every browser known to belong to the same shopper as this visitor id (joined by email fingerprint). */
async function sameShopper(visitorId: string): Promise<{ visitorIds: string[]; personId: string | null }> {
  const v = await prisma.visitor.findUnique({ where: { id: visitorId }, select: { personId: true } });
  if (!v?.personId) return { visitorIds: [visitorId], personId: null };
  const all = await prisma.visitor.findMany({ where: { personId: v.personId }, select: { id: true }, take: 50 });
  const ids = all.map((x) => x.id);
  if (!ids.includes(visitorId)) ids.push(visitorId);
  return { visitorIds: ids, personId: v.personId };
}

export async function sessionsFor(visitorIds: string[], opts: { from?: Date; to?: Date; limit?: number } = {}): Promise<{ sessions: SessionRow[]; strips: Map<string, StripEvent[]> }> {
  if (!visitorIds.length) return { sessions: [], strips: new Map() };
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT s.*, (r."sessionId" IS NOT NULL) recorded, COALESCE(r.bytes, 0) "replayBytes", vs.terms "searchTerms", vs.exact "searchExact", vs.keyword "searchKeyword", ${AD_NAME_COLS}
      FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id LEFT JOIN "VisitSearch" vs ON vs."sessionId" = s.id ${AD_NAME_JOIN}
     WHERE s."visitorId" IN (${Prisma.join(visitorIds)})
       ${opts.from ? Prisma.sql`AND s."startedAt" >= ${opts.from}` : Prisma.empty} ${opts.to ? Prisma.sql`AND s."startedAt" <= ${opts.to}` : Prisma.empty}
     ORDER BY s."startedAt" DESC LIMIT ${opts.limit ?? 30}`;
  const sessions = rows.map((r) => ({ ...r, revenue: r.revenue == null ? null : n(r.revenue), replayBytes: n(r.replayBytes), recorded: Boolean(r.recorded) })) as unknown as SessionRow[];
  return { sessions, strips: await sessionStrips(sessions.map((s) => s.id)) };
}

/** Names for the campaign, ad set and ad ids on credits and touchpoints. */
export async function adNames(rows: { platform: string | null; campaignId: string | null; adsetId: string | null; adId: string | null }[]) {
  const ids = new Set<string>();
  for (const r of rows) {
    if (!r.platform) continue;
    if (r.campaignId) ids.add(`${r.platform}:campaign:${r.campaignId}`);
    if (r.adsetId) ids.add(`${r.platform}:adset:${r.adsetId}`);
    if (r.adId) ids.add(`${r.platform}:ad:${r.adId}`);
  }
  const ents = ids.size ? await prisma.adEntity.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } }) : [];
  return new Map(ents.map((e) => [e.id, e.name]));
}

// ---------------------------------------------------------------- order

/**
 * What Shopify's payments say for one order, read live: used when the stored row predates these columns.
 * Gives up after 4 seconds (the page then shows the stored sales figures only).
 */
export async function livePayments(id: string) {
  const q = `query($id: ID!) { order(id: $id) { totalReceivedSet { shopMoney { amount } } totalRefundedSet { shopMoney { amount } } currentTotalPriceSet { shopMoney { amount } }
    transactions(first: 20) { gateway kind status amountSet { shopMoney { amount } } fees { amount { amount } } } } }`;
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 4000));
  const read = shopifyGql<{ order: Parameters<typeof orderPayments>[0] | null }>(q, { id: `gid://shopify/Order/${id}` }).then((d) => (d.order ? orderPayments(d.order) : null)).catch(() => null);
  return Promise.race([read, timeout]);
}

export async function orderDetail(id: string, model: string, window: number) {
  const order = await prisma.order.findUnique({ where: { id }, include: { lines: { orderBy: { id: "asc" } }, refunds: { orderBy: { createdAt: "asc" } } } });
  if (!order) return null;
  const since = new Date(order.processedAt.getTime() - 90 * DAY);
  const shopper = order.visitorId ? await sameShopper(order.visitorId) : { visitorIds: [] as string[], personId: null };
  const productIds = [...new Set(order.lines.map((l) => l.productId).filter(Boolean) as string[])];
  const [labels, credits, survey, customer, siblings, products, journey, buyVisit] = await Promise.all([
    prisma.shippingLabel.findMany({ where: { orderId: id }, orderBy: { shippedAt: "asc" } }),
    prisma.attributionCredit.findMany({ where: { orderId: id, model, window }, orderBy: { weight: "desc" } }),
    prisma.surveyResponse.findUnique({ where: { orderId: id } }),
    order.customerId ? prisma.customer.findUnique({ where: { id: order.customerId } }) : null,
    order.customerId ? prisma.order.findMany({ where: { customerId: order.customerId, id: { not: id } }, orderBy: { processedAt: "desc" }, take: 6, select: ORDER_LIST }) : [],
    productIds.length ? prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, imageUrl: true } }) : [],
    sessionsFor(shopper.visitorIds, { from: since, to: new Date(order.processedAt.getTime() + 10 * 60_000), limit: 25 }),
    prisma.webSession.findFirst({ where: { orderId: id }, select: { id: true } }),
  ]);
  const names = await adNames(credits);
  return {
    order, labels, survey, customer, siblings, journey, buyVisitId: buyVisit?.id ?? null, shopper,
    images: new Map(products.map((p) => [p.id, p.imageUrl])), inCatalogue: new Set(products.map((p) => p.id)),
    credits: credits.map((c) => ({
      channel: c.channel, platform: c.platform, weight: c.weight, revenue: n(c.revenue),
      campaign: c.platform && c.campaignId ? { id: `${c.platform}:campaign:${c.campaignId}`, name: names.get(`${c.platform}:campaign:${c.campaignId}`) ?? c.campaignId } : c.campaignId ? { id: null, name: c.campaignId } : null,
      ad: c.platform && c.adId ? { id: `${c.platform}:ad:${c.adId}`, name: names.get(`${c.platform}:ad:${c.adId}`) ?? c.adId } : null,
    })),
  };
}

// ---------------------------------------------------------------- product

export type ProductKey = { productId: string } | { sku: string } | { title: string };

export function lineMatch(key: ProductKey, alias: "l" | "x" = "l") {
  const a = Prisma.raw(alias);
  if ("productId" in key) return Prisma.sql`${a}."productId" = ${key.productId}`;
  if ("sku" in key) return Prisma.sql`lower(${a}.sku) = lower(${key.sku})`;
  return Prisma.sql`${a}.title = ${key.title}`;
}

export async function productDetail(key: ProductKey, range: Range, channels: string[]) {
  const product = "productId" in key ? await prisma.product.findUnique({ where: { id: key.productId }, include: { variants: { orderBy: { id: "asc" } } } }) : null;
  const b = utcBounds(range);
  const match = lineMatch(key);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const live = Prisma.sql`o."cancelledAt" IS NULL AND NOT o.test`;
  const inRange = Prisma.sql`o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt}`;
  const [[tot], [life], daily, bySku, byChannel, recent, together, web] = await Promise.all([
    prisma.$queryRaw<Row[]>`
      SELECT COUNT(DISTINCT o.id)::int orders, COALESCE(SUM(l.quantity), 0)::int units, COALESCE(SUM(l.price * l.quantity - l.discount), 0)::float8 revenue, COALESCE(SUM(l.discount), 0)::float8 discounts,
             COALESCE(SUM(l."unitCost" * COALESCE(l."costQuantity", l.quantity)), 0)::float8 cogs, COUNT(*) FILTER (WHERE l."unitCost" IS NULL AND l.price > 0)::int uncosted,
             COUNT(DISTINCT o.id) FILTER (WHERE o."isFirstOrder")::int "newOrders", COUNT(DISTINCT o."customerId")::int customers
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${match} AND ${inRange} AND ${live} ${ch}`,
    prisma.$queryRaw<Row[]>`
      SELECT COUNT(DISTINCT o.id)::int orders, COALESCE(SUM(l.quantity), 0)::int units, COALESCE(SUM(l.price * l.quantity - l.discount), 0)::float8 revenue, MIN(o."processedAt") first, MAX(o."processedAt") last, MAX(l.title) title
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${match} AND ${live}`,
    // Net sales by day from Shopify's per-product sales ledger (the day each sale or refund happened), like the Products list.
    prisma.$queryRaw<Row[]>`
      SELECT ${dayOf(Prisma.sql`s."happenedAt"`)} AS day, SUM(s.quantity)::int units, SUM(s.gross - s.discounts - s.returns)::float8 revenue
        FROM "SaleLine" s JOIN "OrderLine" l ON l.id = s."lineId" JOIN "Order" o ON o.id = s."orderId"
       WHERE ${match} AND s."happenedAt" >= ${b.gte} AND s."happenedAt" < ${b.lt} AND NOT o.test ${ch} GROUP BY 1`,
    prisma.$queryRaw<Row[]>`
      SELECT l.sku, MAX(l.variant) variant, SUM(l.quantity)::int units, SUM(l.price * l.quantity - l.discount)::float8 revenue, SUM(l."unitCost" * COALESCE(l."costQuantity", l.quantity))::float8 cogs, COUNT(DISTINCT o.id)::int orders
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${match} AND ${inRange} AND ${live} ${ch} GROUP BY 1 ORDER BY 4 DESC LIMIT 60`,
    prisma.$queryRaw<Row[]>`
      SELECT o."channelName" channel, COUNT(DISTINCT o.id)::int orders, SUM(l.quantity)::int units, SUM(l.price * l.quantity - l.discount)::float8 revenue
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${match} AND ${inRange} AND ${live} GROUP BY 1 ORDER BY 4 DESC LIMIT 12`,
    prisma.$queryRaw<Row[]>`
      SELECT o.id, o.name, o."processedAt", o."channelName", o."totalSales", o."cancelledAt", SUM(l.quantity)::int qty, SUM(l.price * l.quantity - l.discount)::float8 revenue
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${match} GROUP BY o.id ORDER BY o."processedAt" DESC LIMIT 15`,
    prisma.$queryRaw<Row[]>`
      SELECT MAX(x.title) title, x."productId", MAX(x.sku) sku, COUNT(DISTINCT x."orderId")::int orders
        FROM "OrderLine" x
       WHERE x.price > 0 AND x."orderId" IN (SELECT l."orderId" FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${match} AND ${inRange} AND ${live})
         AND NOT (${"productId" in key ? Prisma.sql`x."productId" = ${key.productId}` : "sku" in key ? Prisma.sql`lower(x.sku) = lower(${key.sku})` : Prisma.sql`x.title = ${key.title}`})
       GROUP BY COALESCE(x."productId", lower(x.sku), x.title), x."productId" ORDER BY 4 DESC LIMIT 8`,
    "productId" in key ? prisma.$queryRaw<Row[]>`
      SELECT COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'product_viewed')::int views, COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'add_to_cart')::int atc
        FROM "Event" e WHERE e.ts >= ${b.gte} AND e.ts < ${b.lt} AND e.type IN ('product_viewed','add_to_cart') AND e.props->>'productId' = ${key.productId}` : Promise.resolve([] as Row[]),
  ]);
  if (!product && !n(life?.orders)) return null;

  // Cost history for every SKU of the product (or the one SKU asked for).
  // Catalogue SKUs plus any other SKU it sold under (a wholesale case SKU, an old SKU), so each row of the SKU table has its cost.
  const skus = [...(product ? product.variants.map((v) => v.sku) : "sku" in key ? [key.sku] : []), ...bySku.map((r) => r.sku)].filter(Boolean) as string[];
  const lower = [...new Set(skus.map((s) => s.toLowerCase()))];
  const costs = lower.length ? await prisma.$queryRaw<Row[]>`SELECT sku, "effectiveFrom", cost::float8 cost, source, note FROM "UnitCost" WHERE lower(sku) IN (${Prisma.join(lower)}) ORDER BY "effectiveFrom" DESC LIMIT 400` : [];
  // Cost in effect today per SKU: the latest row not in the future, a cost you entered beating Inventory Hub on the same day.
  const costNow = new Map<string, number>();
  const today = Date.now();
  const asc = [...costs].sort((x, y) => (x.effectiveFrom as Date).getTime() - (y.effectiveFrom as Date).getTime() || (x.source === "manual" ? 1 : -1));
  for (const c of asc) if ((c.effectiveFrom as Date).getTime() <= today) costNow.set(String(c.sku).toLowerCase(), n(c.cost));

  const byDay = new Map(daily.map((r) => [String(r.day), r]));
  return {
    product, title: product?.title ?? String(life?.title ?? ("sku" in key ? key.sku : "title" in key ? key.title : "Product")),
    totals: { orders: n(tot?.orders), units: n(tot?.units), revenue: n(tot?.revenue), discounts: n(tot?.discounts), cogs: n(tot?.cogs), uncosted: n(tot?.uncosted), newOrders: n(tot?.newOrders), customers: n(tot?.customers) },
    lifetime: { orders: n(life?.orders), units: n(life?.units), revenue: n(life?.revenue), first: (life?.first as Date | null) ?? null, last: (life?.last as Date | null) ?? null },
    series: eachDay(range.from, range.to).map((d) => ({ day: d, units: n(byDay.get(d)?.units), revenue: n(byDay.get(d)?.revenue) })),
    bySku: bySku.map((r) => ({ sku: r.sku as string | null, variant: r.variant as string | null, units: n(r.units), revenue: n(r.revenue), cogs: r.cogs == null ? null : n(r.cogs), orders: n(r.orders) })),
    byChannel: byChannel.map((r) => ({ channel: String(r.channel), orders: n(r.orders), units: n(r.units), revenue: n(r.revenue) })),
    recent: recent.map((r) => ({ id: String(r.id), name: String(r.name), processedAt: r.processedAt as Date, channelName: String(r.channelName), cancelled: Boolean(r.cancelledAt), qty: n(r.qty), revenue: n(r.revenue) })),
    together: together.map((r) => ({ title: String(r.title), productId: r.productId as string | null, sku: r.sku as string | null, orders: n(r.orders) })),
    web: { views: n(web[0]?.views), atc: n(web[0]?.atc) },
    costs: costs.map((c) => ({ sku: String(c.sku), from: c.effectiveFrom as Date, cost: n(c.cost), source: String(c.source), note: c.note as string | null })), costNow,
  };
}

// ---------------------------------------------------------------- customer

export async function customerDetail(id: string, model: string, window: number) {
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) return null;
  const [orders, [agg], items, persons, firstCredit] = await Promise.all([
    prisma.order.findMany({ where: { customerId: id }, orderBy: { processedAt: "desc" }, take: 100, select: { ...ORDER_LIST, discountCodes: true, visitorId: true, country: true, province: true, test: true } }),
    prisma.$queryRaw<Row[]>`
      SELECT COUNT(*)::int orders, COALESCE(SUM("netSales"), 0)::float8 net, COALESCE(SUM(returns), 0)::float8 returns, COALESCE(SUM(discounts), 0)::float8 discounts, COALESCE(SUM(units), 0)::int units,
             COALESCE(SUM("netSales" + "shippingCharged" - COALESCE(cogs, 0) - COALESCE("shippingCost", 0) - COALESCE("paymentFees", 0) - COALESCE("channelFees", 0)), 0)::float8 profit,
             MIN("processedAt") first, MAX("processedAt") last
        FROM "Order" WHERE "customerId" = ${id} AND "cancelledAt" IS NULL AND NOT test`,
    prisma.$queryRaw<Row[]>`
      SELECT MAX(l.title) title, l."productId", MAX(l.sku) sku, SUM(l.quantity)::int units, COUNT(DISTINCT o.id)::int orders, SUM(l.price * l.quantity - l.discount)::float8 revenue
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE o."customerId" = ${id} AND o."cancelledAt" IS NULL AND l.price > 0
       GROUP BY COALESCE(l."productId", lower(l.sku), l.title), l."productId" ORDER BY 4 DESC LIMIT 12`,
    prisma.person.findMany({ where: { OR: [{ customerId: id }, ...(customer.emailHash ? [{ emailHash: customer.emailHash }] : [])] }, select: { id: true } }),
    prisma.$queryRaw<Row[]>`
      SELECT c.channel, c.weight FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE o."customerId" = ${id} AND c.model = ${model} AND c.window = ${window} AND o."cancelledAt" IS NULL
       ORDER BY o."processedAt" ASC, c.weight DESC LIMIT 1`,
  ]);
  // Browsers: the ones saved on this customer's orders plus any joined to them by email fingerprint.
  const vids = new Set(orders.map((o) => o.visitorId).filter(Boolean) as string[]);
  if (persons.length) for (const v of await prisma.visitor.findMany({ where: { personId: { in: persons.map((p) => p.id) } }, select: { id: true }, take: 50 })) vids.add(v.id);
  const [journey, lineRows] = await Promise.all([
    customerJourney(id, [...vids]),
    prisma.$queryRaw<{ orderId: string; key: string; title: string }[]>`
      SELECT l."orderId", COALESCE(l."productId", 't:' || l.title) key, l.title FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
       WHERE o."customerId" = ${id} AND l.price > 0 ORDER BY o."processedAt" DESC LIMIT 2000`,
  ]);
  // Product keys per order, keyed the same way as reorder timing (product id, or title for lines with no product).
  const lines = new Map<string, { key: string; title: string }[]>();
  for (const l of lineRows) lines.set(l.orderId, [...(lines.get(l.orderId) ?? []), { key: l.key, title: l.title }]);
  const place = orders.find((o) => o.country || o.province);
  return {
    customer, orders, items: items.map((r) => ({ title: String(r.title), productId: r.productId as string | null, sku: r.sku as string | null, units: n(r.units), orders: n(r.orders), revenue: n(r.revenue) })),
    totals: { orders: n(agg?.orders), net: n(agg?.net), returns: n(agg?.returns), discounts: n(agg?.discounts), units: n(agg?.units), profit: n(agg?.profit), first: (agg?.first as Date | null) ?? null, last: (agg?.last as Date | null) ?? null },
    firstChannel: (firstCredit[0]?.channel as string | undefined) ?? null, visitorIds: [...vids], journey, lines,
    place: place ? [place.province, place.country].filter(Boolean).join(", ") : [customer.province, customer.country].filter(Boolean).join(", "),
  };
}

// ---------------------------------------------------------------- ad (campaign, ad set or ad)

const AD_COL = { campaign: "campaignId", adset: "adsetId", ad: "adId" } as const;

export async function adDetail(id: string, range: Range, channels: string[], model: string, window: number) {
  const ent = await prisma.adEntity.findUnique({ where: { id } });
  if (!ent || !(ent.level in AD_COL)) return null;
  const col = Prisma.raw(`"${AD_COL[ent.level as keyof typeof AD_COL]}"`);
  const b = utcBounds(range);
  const from = new Date(range.from), to = new Date(range.to);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const childLevel = ent.level === "campaign" ? "adset" : ent.level === "adset" ? "ad" : null;
  const childCol = childLevel ? Prisma.raw(`"${AD_COL[childLevel]}"`) : null;
  const [daily, creditDaily, orders, parents, childStats, childCredits, [account]] = await Promise.all([
    prisma.$queryRaw<Row[]>`
      SELECT to_char(s.date, 'YYYY-MM-DD') AS day, SUM(s.spend)::float8 spend, SUM(s.impressions)::int impressions, SUM(s.clicks)::int clicks, SUM(s."platPurchases")::float8 purchases, SUM(s."platValue")::float8 value
        FROM "AdStatDaily" s WHERE s.platform = ${ent.platform} AND s.${col} = ${ent.externalId} AND s.date >= ${from} AND s.date <= ${to} GROUP BY 1`,
    prisma.$queryRaw<Row[]>`
      SELECT ${dayOf(Prisma.sql`o."processedAt"`)} AS day, SUM(c.weight)::float8 orders, SUM(c.revenue)::float8 revenue, COALESCE(SUM(c.profit), 0)::float8 profit, COALESCE(SUM(c.weight) FILTER (WHERE c."isNewCustomer"), 0)::float8 "newOrders"
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = ${model} AND c.window = ${window} AND c.platform = ${ent.platform} AND c.${col} = ${ent.externalId} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch} GROUP BY 1`,
    prisma.$queryRaw<Row[]>`
      SELECT o.id, o.name, o."processedAt", o."channelName", o."netSales"::float8 net, o."isFirstOrder", SUM(c.weight)::float8 weight, SUM(c.revenue)::float8 revenue
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = ${model} AND c.window = ${window} AND c.platform = ${ent.platform} AND c.${col} = ${ent.externalId} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch}
       GROUP BY o.id ORDER BY o."processedAt" DESC LIMIT 25`,
    prisma.adEntity.findMany({ where: { platform: ent.platform, OR: [...(ent.campaignId && ent.level !== "campaign" ? [{ level: "campaign", externalId: ent.campaignId }] : []), ...(ent.adsetId && ent.level === "ad" ? [{ level: "adset", externalId: ent.adsetId }] : []), { id: "-" }] }, select: { id: true, name: true, level: true } }),
    childCol ? prisma.$queryRaw<Row[]>`
      SELECT s.${childCol} id, SUM(s.spend)::float8 spend, SUM(s.clicks)::int clicks, SUM(s."platPurchases")::float8 purchases, SUM(s."platValue")::float8 value
        FROM "AdStatDaily" s WHERE s.platform = ${ent.platform} AND s.${col} = ${ent.externalId} AND s.date >= ${from} AND s.date <= ${to} AND s.${childCol} IS NOT NULL GROUP BY 1` : Promise.resolve([] as Row[]),
    childCol ? prisma.$queryRaw<Row[]>`
      SELECT c.${childCol} id, SUM(c.weight)::float8 orders, SUM(c.revenue)::float8 revenue
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = ${model} AND c.window = ${window} AND c.platform = ${ent.platform} AND c.${col} = ${ent.externalId} AND c.${childCol} IS NOT NULL AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch} GROUP BY 1` : Promise.resolve([] as Row[]),
    prisma.$queryRaw<Row[]>`SELECT name FROM "AdAccount" WHERE id = ${`${ent.platform}:${ent.accountId}`} OR "externalId" = ${ent.accountId} LIMIT 1`,
  ]);
  const childIds = [...new Set([...childStats, ...childCredits].map((r) => String(r.id)))];
  const childEnts = childLevel && childIds.length ? await prisma.adEntity.findMany({ where: { platform: ent.platform, level: childLevel, externalId: { in: childIds } }, select: { id: true, externalId: true, name: true, status: true } }) : [];
  const cs = new Map(childStats.map((r) => [String(r.id), r])), cc = new Map(childCredits.map((r) => [String(r.id), r]));
  const sd = new Map(daily.map((r) => [String(r.day), r])), cd = new Map(creditDaily.map((r) => [String(r.day), r]));
  const series = eachDay(range.from, range.to).map((d) => ({ day: d, spend: n(sd.get(d)?.spend), revenue: n(cd.get(d)?.revenue) }));
  const sum = (rows: Row[], k: string) => rows.reduce((a, r) => a + n(r[k]), 0);
  return {
    ent, account: (account?.name as string | undefined) ?? null, series, childLevel,
    parents: parents.sort((a, b) => (a.level === "campaign" ? -1 : 1) - (b.level === "campaign" ? -1 : 1)),
    totals: { spend: sum(daily, "spend"), impressions: sum(daily, "impressions"), clicks: sum(daily, "clicks"), platPurchases: sum(daily, "purchases"), platValue: sum(daily, "value"), orders: sum(creditDaily, "orders"), revenue: sum(creditDaily, "revenue"), profit: sum(creditDaily, "profit"), newOrders: sum(creditDaily, "newOrders") },
    children: childIds.map((x) => { const e = childEnts.find((c) => c.externalId === x); return { id: e?.id ?? null, name: e?.name ?? x, status: e?.status ?? null, spend: n(cs.get(x)?.spend), clicks: n(cs.get(x)?.clicks), platValue: n(cs.get(x)?.value), orders: n(cc.get(x)?.orders), revenue: n(cc.get(x)?.revenue) }; }).sort((a, b) => b.spend - a.spend || b.revenue - a.revenue),
    orders: orders.map((r) => ({ id: String(r.id), name: String(r.name), processedAt: r.processedAt as Date, channelName: String(r.channelName), net: n(r.net), isFirstOrder: Boolean(r.isFirstOrder), weight: n(r.weight), revenue: n(r.revenue) })),
  };
}

// ---------------------------------------------------------------- customer journey

export type JourneyItem =
  | { kind: "order"; at: Date; id: string; name: string; channelName: string; net: number; units: number; items: string[]; codes: string[]; cancelled: boolean; test: boolean; isFirst: boolean }
  | { kind: "refund"; at: Date; orderId: string; orderName: string; amount: number }
  | { kind: "visit"; at: Date; touch: "ad" | "email" | "sms" | "visit"; session: SessionRow; strip: StripEvent[]; campaign: { name: string; href: string | null } | null; ad: { name: string; href: string | null } | null }
  | { kind: "shopify_visit"; at: Date; exact: boolean; which: "first" | "last"; orderId: string; orderName: string; channel: string; campaign: { name: string; href: string | null } | null; landing: string | null; referrer: string | null };

const touchOf = (channel: string): "ad" | "email" | "sms" | "visit" => (channel.endsWith("_paid") ? "ad" : channel === "email" ? "email" : channel === "sms" ? "sms" : "visit");

/**
 * One customer's whole story, newest first: every website visit the pixel saw from any of their browsers
 * (ad clicks and email clicks are visits that came from an ad or an email), the visits Shopify recorded
 * before each order (Shopify's first and last visit, or the order's landing page for older orders), each order
 * and each refund. Visits Shopify recorded are left out when the pixel saw the same visit (within 30 minutes).
 */
export async function customerJourney(customerId: string, visitorIds: string[], opts: { sessions?: number } = {}) {
  const [orders, refunds, visits] = await Promise.all([
    prisma.order.findMany({
      where: { customerId }, orderBy: { processedAt: "desc" }, take: 200,
      select: { id: true, name: true, processedAt: true, channelName: true, netSales: true, units: true, discountCodes: true, cancelledAt: true, test: true, isFirstOrder: true,
        landingSite: true, referringSite: true, visits: true, lines: { where: { price: { gt: 0 } }, select: { title: true, quantity: true }, orderBy: { id: "asc" } } },
    }),
    prisma.refund.findMany({ where: { order: { customerId } }, select: { createdAt: true, amount: true, orderId: true, order: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 200 }),
    sessionsFor(visitorIds, { limit: opts.sessions ?? 150 }),
  ]);
  const sids = visits.sessions.map((s) => s.id);
  const tps = sids.length ? await prisma.touchpoint.findMany({ where: { sessionId: { in: sids } }, select: { sessionId: true, platform: true, campaignId: true, adsetId: true, adId: true } }) : [];

  // Shopify's record of the visits before each order.
  type SV = { at: string; url: string | null; ref: string | null; utm: Record<string, string> | null };
  const shopVisits: { at: Date; exact: boolean; which: "first" | "last"; o: (typeof orders)[number]; url: string | null; ref: string | null; utm: Record<string, string> | null }[] = [];
  for (const o of orders) {
    if (o.test) continue;
    const v = o.visits as { first: SV | null; last: SV | null } | null;
    if (v?.first || v?.last) {
      if (v.first) shopVisits.push({ at: new Date(v.first.at), exact: true, which: "first", o, url: v.first.url, ref: v.first.ref, utm: v.first.utm });
      if (v.last && v.last.at !== v.first?.at) shopVisits.push({ at: new Date(v.last.at), exact: true, which: "last", o, url: v.last.url, ref: v.last.ref, utm: v.last.utm });
    } else if (o.landingSite || o.referringSite) {
      shopVisits.push({ at: new Date(o.processedAt.getTime() - 60_000), exact: false, which: "first", o, url: o.landingSite, ref: o.referringSite, utm: null });
    }
  }
  const classified = shopVisits.map((x) => {
    let url = x.url || "/";
    if (!/^https?:\/\//i.test(url)) url = `https://syruvia.com${url.startsWith("/") ? "" : "/"}${url}`;
    try { const u = new URL(url); for (const [k, val] of Object.entries(x.utm ?? {})) u.searchParams.set(`utm_${k}`, val); url = u.toString(); } catch { /* keep as is */ }
    return { x, c: classifyLanding({ url, referrer: x.ref }) };
  });

  const names = await adNames([
    ...tps.map((t) => ({ platform: t.platform, campaignId: t.campaignId, adsetId: null, adId: t.adId })),
    ...classified.map(({ c }) => ({ platform: platformOf(c.channel), campaignId: c.campaignId, adsetId: null, adId: null })),
  ]);
  const named = (platform: string | null, level: "campaign" | "ad", id: string | null, fallback?: string | null) => {
    if (!id) return fallback ? { name: fallback, href: null } : null;
    const key = platform ? `${platform}:${level}:${id}` : null;
    const nm = key ? names.get(key) : undefined;
    return { name: nm ?? fallback ?? id, href: nm && key ? `/ads/${encodeURIComponent(key)}` : null };
  };
  const tpBySession = new Map(tps.map((t) => [t.sessionId!, t]));

  const items: JourneyItem[] = [];
  for (const s of visits.sessions) {
    const t = tpBySession.get(s.id);
    items.push({
      kind: "visit", at: new Date(s.startedAt), touch: touchOf(s.channel), session: s, strip: visits.strips.get(s.id) ?? [],
      campaign: !t?.campaignId && s.campaignName && s.campaignKey ? { name: s.campaignName, href: `/ads/${encodeURIComponent(s.campaignKey)}` } : named(t?.platform ?? platformOf(s.channel), "campaign", t?.campaignId ?? null, s.campaign),
      ad: named(t?.platform ?? null, "ad", t?.adId ?? null),
    });
  }
  const pixelTimes = visits.sessions.map((s) => new Date(s.startedAt).getTime());
  const oldestPixel = pixelTimes.length ? Math.min(...pixelTimes) : Infinity;
  for (const { x, c } of classified) {
    const ts = x.at.getTime();
    // Seen by the pixel already: a session within 30 minutes, or (no exact time) any session in the day before the order.
    const dup = x.exact ? pixelTimes.some((p) => Math.abs(p - ts) < 30 * 60_000) : ts > oldestPixel && pixelTimes.some((p) => p <= ts && p > ts - DAY);
    if (dup) continue;
    items.push({ kind: "shopify_visit", at: x.at, exact: x.exact, which: x.which, orderId: x.o.id, orderName: x.o.name, channel: c.channel,
      campaign: named(platformOf(c.channel), "campaign", c.campaignId, c.campaign), landing: x.url, referrer: x.ref });
  }
  for (const o of orders) {
    const seen = new Map<string, number>();
    for (const l of o.lines) seen.set(l.title, (seen.get(l.title) ?? 0) + l.quantity);
    items.push({ kind: "order", at: o.processedAt, id: o.id, name: o.name, channelName: o.channelName, net: n(o.netSales), units: o.units,
      items: [...seen].map(([t, q]) => (q > 1 ? `${q} × ${t}` : t)), codes: o.discountCodes, cancelled: !!o.cancelledAt, test: o.test, isFirst: o.isFirstOrder });
  }
  for (const r of refunds) items.push({ kind: "refund", at: r.createdAt, orderId: r.orderId, orderName: r.order.name, amount: n(r.amount) });
  // Newest first; at the same moment an order sits above the visit that led to it.
  const rank = { refund: 0, order: 1, visit: 2, shopify_visit: 3 } as const;
  items.sort((a, b) => b.at.getTime() - a.at.getTime() || rank[a.kind] - rank[b.kind]);
  return {
    items,
    counts: {
      visits: visits.sessions.length, adClicks: items.filter((i) => (i.kind === "visit" && i.touch === "ad") || (i.kind === "shopify_visit" && i.channel.endsWith("_paid"))).length,
      emailClicks: items.filter((i) => i.kind === "visit" && (i.touch === "email" || i.touch === "sms")).length,
      orders: orders.filter((o) => !o.test).length, refunds: refunds.length, shopifyVisits: items.filter((i) => i.kind === "shopify_visit").length,
    },
    sessionsCapped: visits.sessions.length >= (opts.sessions ?? 150), ordersCapped: orders.length >= 200,
  };
}
