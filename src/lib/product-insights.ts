// Data behind the product page's "Profit and pricing" and "Customers" tabs: per-unit sales and costs by sales
// channel and SKU, ad cost shared out by attribution, repeat buying, what buyers get next, lifetime value of
// customers who started with the product, discount use and a 12-month trend. The maths on top is in product-math.ts.
import { Prisma } from "@prisma/client";
import { lineMatch, type ProductKey } from "./records";
import { cached, timedQuery } from "./timed";
import { STORE_TZ, utcBounds, type Range } from "./tz";
import { reorderStats } from "./reorder";
import { ZERO, type Customers, type EconRow, type RangeMix } from "./product-math";

const n = (v: unknown) => (v == null ? 0 : Number(v));
type Row = Record<string, unknown>;

/** Sales channels that charge a commission on every order. An order there with no fee on record is "fee missing". */
export const MARKETPLACES = ["faire", "target", "temu", "syruvia_commercium", "etsy", "syncee_for_suppliers", "syruvia_airgoods_api_connector", "tiktok_shop", "tiktok", "amazon", "walmart"];

const live = Prisma.sql`o."cancelledAt" IS NULL AND NOT o.test`;
const lineRev = Prisma.sql`(l.price * l.quantity - l.discount)`;

// ---------------------------------------------------------------- ad spend, shared out

type AdBasis = { spend: Record<string, number>; basis: Record<string, number>; all: number; shop: number };

/** Spend per marketing channel for the dates, and the credited sales each one is shared over. Same for every product, so kept 10 minutes. */
function adBasis(range: Range, model: string, window: number): Promise<AdBasis> {
  return cached(`product-ad-basis:${range.from}:${range.to}:${model}:${window}`, 10 * 60_000, async () => {
    const b = utcBounds(range);
    const from = new Date(range.from), to = new Date(range.to);
    const [spend, basis] = await Promise.all([
      timedQuery<Row>(Prisma.sql`
        SELECT CASE WHEN platform = 'impact' THEN 'affiliate' ELSE platform || '_paid' END ch, SUM(spend)::float8 s FROM "AdStatDaily" WHERE date >= ${from} AND date <= ${to} GROUP BY 1
        UNION ALL SELECT channel, SUM(amount)::float8 FROM "ManualSpend" WHERE date >= ${from} AND date <= ${to} GROUP BY 1`),
      timedQuery<Row>(Prisma.sql`
        WITH ord AS (
          SELECT o.id, o."channelKey", (SELECT SUM(x.price * x.quantity - x.discount) FROM "OrderLine" x WHERE x."orderId" = o.id)::float8 rev
            FROM "Order" o WHERE o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND ${live}
        )
        SELECT '*all' k, SUM(rev)::float8 v FROM ord
        UNION ALL SELECT '*shop', SUM(rev)::float8 FROM ord WHERE "channelKey" = 'shop'
        UNION ALL SELECT c.channel, SUM(c.weight * ord.rev)::float8 FROM ord JOIN "AttributionCredit" c ON c."orderId" = ord.id AND c.model = ${model} AND c.window = ${window} GROUP BY 1`, 30_000),
    ]);
    const s: Record<string, number> = {}, bs: Record<string, number> = {};
    for (const r of spend) s[String(r.ch)] = (s[String(r.ch)] ?? 0) + n(r.s);
    for (const r of basis) bs[String(r.k)] = n(r.v);
    return { spend: s, basis: bs, all: bs["*all"] ?? 0, shop: bs["*shop"] ?? 0 };
  });
}

// ---------------------------------------------------------------- what each product costs to ship on its own

type ShipRates = { json: string; median: number };

/** Label per unit for every product, from the last 180 days of orders that had only that product (3+ orders). Used to
 *  split a mixed order's label fairly: a 6-pack carries more of the box than a pump. Same for every product, kept an hour. */
function shipRates(): Promise<ShipRates> {
  return cached("product-ship-rates", 60 * 60_000, async () => {
    const rows = await timedQuery<Row>(Prisma.sql`
      WITH ord AS (
        SELECT o.id, o."shippingCost" sc FROM "Order" o WHERE o."processedAt" >= now() - interval '180 days' AND ${live} AND o."shippingCost" > 0
      ), ln AS (
        SELECT l."orderId" oid, l."productId" pid, SUM(l.quantity) q FROM "OrderLine" l JOIN ord ON ord.id = l."orderId" WHERE l.price > 0 GROUP BY 1, 2
      ), one AS (SELECT oid FROM ln GROUP BY 1 HAVING COUNT(*) = 1)
      SELECT ln.pid, (SUM(ord.sc) / SUM(ln.q))::float8 rate FROM ln JOIN one USING (oid) JOIN ord ON ord.id = ln.oid
       WHERE ln.pid IS NOT NULL GROUP BY 1 HAVING COUNT(*) >= 3`, 30_000);
    const m: Record<string, number> = {};
    for (const r of rows) if (n(r.rate) > 0) m[String(r.pid)] = n(r.rate);
    const v = Object.values(m).sort((a, b) => a - b);
    return { json: JSON.stringify(m), median: v.length ? v[Math.floor(v.length / 2)] : 1 };
  });
}

// ---------------------------------------------------------------- per-unit sales and costs

export type Economics = { rows: EconRow[]; adSpend: number; adShared: number; adChannels: { channel: string; spend: number; share: number }[] };

export async function productEconomics(key: ProductKey, range: Range, model: string, window: number): Promise<Economics> {
  const b = utcBounds(range);
  const match = lineMatch(key), matchX = lineMatch(key, "x");
  const inRange = Prisma.sql`o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt}`;
  const rates = await shipRates();
  const [ledger, orders, credits, ads] = await Promise.all([
    // Sales side: Shopify's per-product ledger, every sales channel, on the day each sale or refund happened.
    timedQuery<Row>(Prisma.sql`
      SELECT o."channelKey" ck, MAX(o."channelName") cn, lower(l.sku) sku, MAX(l.sku) "skuRaw", MAX(l.variant) variant,
             COALESCE(SUM(s.quantity) FILTER (WHERE s.quantity > 0), 0)::float8 sold, COALESCE(-SUM(s.quantity) FILTER (WHERE s.quantity < 0), 0)::float8 returned,
             SUM(s.gross)::float8 gross, SUM(s.discounts)::float8 discounts, SUM(s.returns)::float8 returns,
             COALESCE(SUM(l."unitCost" * CASE WHEN s.quantity >= 0 THEN s.quantity ELSE GREATEST(s.quantity, COALESCE(l."costQuantity", l.quantity) - l.quantity) END), 0)::float8 cogs,
             COALESCE(SUM(s.quantity) FILTER (WHERE l."unitCost" IS NULL AND l.price > 0 AND s.quantity > 0), 0)::float8 uncosted
        FROM "SaleLine" s JOIN "OrderLine" l ON l.id = s."lineId" JOIN "Order" o ON o.id = s."orderId"
       WHERE ${match} AND s."happenedAt" >= ${b.gte} AND s."happenedAt" < ${b.lt} AND NOT o.test
       GROUP BY 1, 3`),
    // Order costs. The label, shipping paid and payment fee as the item's own: orders with only this product
    // ("alone"), split over its units. Orders with other items too: its fair share of the label, split by what each
    // item costs to ship on its own (shipRates), for when too few orders had it alone. Marketplace fees by value.
    timedQuery<Row>(Prisma.sql`
      SELECT o."channelKey" ck, MAX(o."channelName") cn, lower(l.sku) sku, MAX(l.sku) "skuRaw", MAX(l.variant) variant, SUM(l.quantity)::float8 ordered,
             COALESCE(SUM(o."shippingCost" * l.quantity / NULLIF(t.q, 0)), 0)::float8 ship,
             COALESCE(SUM(o."shippingCharged" * l.quantity / NULLIF(t.q, 0)), 0)::float8 "shipCharged",
             COALESCE(SUM(o."paymentFees" * ${lineRev} / NULLIF(t.rev, 0)), 0)::float8 "payFees",
             COALESCE(SUM(o."channelFees" * ${lineRev} / NULLIF(t.rev, 0)), 0)::float8 "chanFees",
             COALESCE(SUM(l.quantity) FILTER (WHERE o."shippingCost" IS NULL), 0)::float8 "noShip",
             COALESCE(SUM(l.quantity) FILTER (WHERE o."channelFees" IS NULL AND o."channelKey" IN (${Prisma.join(MARKETPLACES)})), 0)::float8 "noFee",
             COALESCE(SUM(l.quantity) FILTER (WHERE o."paymentFees" IS NULL), 0)::float8 "noPay",
             COUNT(DISTINCT o.id) FILTER (WHERE t.other = 0 AND o."shippingCost" IS NOT NULL)::float8 "aloneOrders",
             COALESCE(SUM(l.quantity) FILTER (WHERE t.other = 0 AND o."shippingCost" IS NOT NULL), 0)::float8 "aloneUnits",
             COALESCE(SUM(o."shippingCost" * l.quantity / NULLIF(t.pq, 0)) FILTER (WHERE t.other = 0), 0)::float8 "aloneShip",
             COALESCE(SUM(o."shippingCharged" * l.quantity / NULLIF(t.pq, 0)) FILTER (WHERE t.other = 0 AND o."shippingCost" IS NOT NULL), 0)::float8 "aloneShipCharged",
             COUNT(DISTINCT o.id) FILTER (WHERE t.other = 0 AND o."paymentFees" IS NOT NULL)::float8 "aloneFeeOrders",
             COALESCE(SUM(l.quantity) FILTER (WHERE t.other = 0 AND o."paymentFees" IS NOT NULL), 0)::float8 "aloneFeeUnits",
             COALESCE(SUM(o."paymentFees" * l.quantity / NULLIF(t.pq, 0)) FILTER (WHERE t.other = 0), 0)::float8 "aloneFees",
             COALESCE(SUM(l.quantity) FILTER (WHERE t.other > 0 AND o."shippingCost" IS NOT NULL), 0)::float8 "mixedUnits",
             COALESCE(SUM(o."shippingCost" * l.quantity * COALESCE((${rates.json}::jsonb ->> l."productId")::float8, ${rates.median}) / NULLIF(t.w, 0)) FILTER (WHERE t.other > 0), 0)::float8 "mixedShip"
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
        JOIN LATERAL (
          SELECT SUM(x.quantity) q, SUM(x.price * x.quantity - x.discount) rev,
                 SUM(x.quantity) FILTER (WHERE ${matchX}) pq,
                 COUNT(*) FILTER (WHERE x.price > 0 AND NOT COALESCE(${matchX}, false)) other,
                 SUM(x.quantity * COALESCE((${rates.json}::jsonb ->> x."productId")::float8, ${rates.median})) w
            FROM "OrderLine" x WHERE x."orderId" = o.id
        ) t ON true
       WHERE ${match} AND ${inRange} AND ${live}
       GROUP BY 1, 3`),
    // The product's sales in each ad channel's credited orders (weight × line), plus its Shop and all-order sales for the other two rules.
    timedQuery<Row>(Prisma.sql`
      WITH pl AS (
        SELECT l."orderId", o."channelKey" ck, lower(l.sku) sku, SUM(${lineRev})::float8 lr
          FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${match} AND ${inRange} AND ${live} GROUP BY 1, 2, 3
      )
      SELECT pl.ck, pl.sku, '*all' mch, SUM(pl.lr)::float8 v FROM pl GROUP BY 1, 2
      UNION ALL
      SELECT pl.ck, pl.sku, c.channel, SUM(c.weight * pl.lr)::float8 FROM pl JOIN "AttributionCredit" c ON c."orderId" = pl."orderId" AND c.model = ${model} AND c.window = ${window} GROUP BY 1, 2, 3`),
    adBasis(range, model, window),
  ]);

  const k = (ck: unknown, sku: unknown) => `${ck}|${sku ?? ""}`;
  const rows = new Map<string, EconRow>();
  const get = (r: Row) => {
    const id = k(r.ck, r.sku);
    let x = rows.get(id);
    if (!x) {
      x = { channelKey: String(r.ck), channelName: String(r.cn ?? r.ck), sku: (r.skuRaw as string | null) ?? null, variant: (r.variant as string | null) ?? null,
        ...ZERO };
      rows.set(id, x);
    }
    if (!x.variant && r.variant) x.variant = String(r.variant);
    return x;
  };
  for (const r of ledger) Object.assign(get(r), { sold: n(r.sold), returned: n(r.returned), gross: n(r.gross), discounts: n(r.discounts), returns: n(r.returns), cogs: n(r.cogs), uncostedUnits: n(r.uncosted) });
  for (const r of orders) Object.assign(get(r), {
    ordered: n(r.ordered), ship: n(r.ship), shipCharged: n(r.shipCharged), payFees: n(r.payFees), chanFees: n(r.chanFees), noShipUnits: n(r.noShip), noFeeUnits: n(r.noFee),
    noPayUnits: n(r.noPay), aloneOrders: n(r.aloneOrders), aloneUnits: n(r.aloneUnits), aloneShip: n(r.aloneShip), aloneShipCharged: n(r.aloneShipCharged),
    aloneFeeOrders: n(r.aloneFeeOrders), aloneFeeUnits: n(r.aloneFeeUnits), aloneFees: n(r.aloneFees), mixedUnits: n(r.mixedUnits), mixedShip: n(r.mixedShip),
  });

  // Ad cost: spend × (this product's credited sales in the channel ÷ all credited sales in it).
  const prodAll = new Map<string, number>(), prodBy = new Map<string, Map<string, number>>();
  for (const r of credits) {
    const id = k(r.ck, r.sku);
    if (r.mch === "*all") { prodAll.set(id, n(r.v)); continue; }
    const m = prodBy.get(String(r.mch)) ?? new Map<string, number>();
    m.set(id, n(r.v));
    prodBy.set(String(r.mch), m);
  }
  let adShared = 0;
  const adChannels: Economics["adChannels"] = [];
  for (const [ch, spend] of Object.entries(ads.spend)) {
    if (!(spend > 0)) continue;
    let part: Map<string, number>, total: number;
    if (ch === "shop_app" && ads.shop > 0) { // Shop Campaigns: paid per sale on the Shop app
      part = new Map([...prodAll].filter(([id]) => id.startsWith("shop|"))); total = ads.shop;
    } else if ((ads.basis[ch] ?? 0) > 0) { part = prodBy.get(ch) ?? new Map(); total = ads.basis[ch]; }
    else { part = prodAll; total = ads.all; } // nothing credited to it: spread over every order by sales
    if (!(total > 0)) continue;
    let share = 0;
    for (const [id, v] of part) {
      const x = rows.get(id);
      if (!x) continue;
      const a = (spend * v) / total;
      x.ads += a; share += a;
    }
    adShared += share;
    adChannels.push({ channel: ch, spend, share });
  }
  return {
    rows: [...rows.values()], adSpend: Object.values(ads.spend).reduce((a, x) => a + Math.max(0, x), 0), adShared,
    adChannels: adChannels.sort((a, b) => b.share - a.share),
  };
}

// ---------------------------------------------------------------- customers (all time, picked sales channels)

const NEXT_LIMIT = 8;

/** The customer side, Klaviyo product-analysis style: repeat curve, what they buy next, lifetime value of customers who started with it. */
export function productCustomers(key: ProductKey, channels: string[], title: string): Promise<Customers | null> {
  if (!channels.length) return Promise.resolve(null);
  return cached(`product-customers:${JSON.stringify(key)}:${[...channels].sort().join(",")}`, 15 * 60_000, () => customersRun(key, channels, title));
}

async function customersRun(key: ProductKey, channels: string[], title: string): Promise<Customers | null> {
  const match = lineMatch(key);
  const ch = Prisma.sql`o."channelKey" IN (${Prisma.join(channels)})`;
  const custLive = Prisma.sql`o."customerId" IS NOT NULL AND ${live} AND ${ch}`;
  const [curveRows, nextRows, ltvRows, base, stats] = await Promise.all([
    // Each buyer's first purchase of the product and the next one (same rule as Reorder timing: under 2 days apart is a top-up).
    timedQuery<Row>(Prisma.sql`
      WITH p AS (
        SELECT o."customerId" cid, o.id oid, o."processedAt" ts FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
         WHERE ${match} AND ${custLive} AND l.price > 0 GROUP BY 1, 2, 3
      ), g AS (
        SELECT cid, ts, ROW_NUMBER() OVER (PARTITION BY cid ORDER BY ts, oid) k, LEAD(ts) OVER (PARTITION BY cid ORDER BY ts, oid) nxt FROM p
      ), f AS (
        SELECT g.cid, g.ts, CASE WHEN g.nxt - g.ts >= interval '2 days' THEN g.nxt END again,
               (SELECT MIN(o."processedAt") FROM "Order" o WHERE o."customerId" = g.cid AND ${live} AND ${ch} AND o."processedAt" >= g.ts + interval '2 days') any_next
          FROM g WHERE k = 1
      )
      SELECT d.days, COUNT(*) FILTER (WHERE f.ts < now() - make_interval(days => d.days))::int eligible,
             COUNT(*) FILTER (WHERE f.ts < now() - make_interval(days => d.days) AND f.again < f.ts + make_interval(days => d.days))::int again,
             COUNT(*) FILTER (WHERE f.ts < now() - make_interval(days => d.days) AND f.any_next < f.ts + make_interval(days => d.days))::int "anyAgain",
             COUNT(*)::int buyers
        FROM f CROSS JOIN (VALUES (30), (60), (90), (180), (365)) d(days) GROUP BY d.days ORDER BY d.days`),
    // What's in the buyer's next order after their first purchase of the product.
    timedQuery<Row>(Prisma.sql`
      WITH f AS (
        SELECT DISTINCT ON (o."customerId") o."customerId" cid, o.id oid, o."processedAt" ts FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
         WHERE ${match} AND ${custLive} AND l.price > 0 ORDER BY o."customerId", o."processedAt", o.id
      ), nx AS (
        SELECT f.cid, (SELECT o.id FROM "Order" o WHERE o."customerId" = f.cid AND ${live} AND ${ch} AND o."processedAt" > f.ts AND o.id <> f.oid ORDER BY o."processedAt", o.id LIMIT 1) nid FROM f
      )
      SELECT COALESCE(l."productId", 't:' || l.title) pk, MAX(l."productId") pid, MAX(l.title) title, COUNT(DISTINCT nx.cid)::int customers,
             BOOL_OR(${match}) same, (SELECT COUNT(*) FROM nx WHERE nid IS NOT NULL)::int base
        FROM nx JOIN "OrderLine" l ON l."orderId" = nx.nid WHERE l.price > 0
       GROUP BY 1 ORDER BY 4 DESC LIMIT ${NEXT_LIMIT}`),
    // First 365 days of customers whose first order had the product (first order 1 to 2 years ago, so everyone has a full year).
    timedQuery<Row>(Prisma.sql`
      WITH c AS (
        SELECT DISTINCT o."customerId" cid, o."processedAt" ts FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
         WHERE ${match} AND ${custLive} AND o."isFirstOrder" AND l.price > 0
           AND o."processedAt" >= now() - interval '730 days' AND o."processedAt" < now() - interval '365 days'
      )
      SELECT COUNT(DISTINCT c.cid)::int customers, COALESCE(SUM(o."netSales"), 0)::float8 net, COUNT(o.id)::int orders
        FROM c JOIN "Order" o ON o."customerId" = c.cid AND ${live} AND ${ch} AND o."processedAt" >= c.ts AND o."processedAt" < c.ts + interval '365 days'`),
    ltvBaseline(channels),
    reorderStats(channels).catch(() => []),
  ]);
  const buyers = n(curveRows[0]?.buyers);
  if (!buyers) return null;
  const pk = "productId" in key ? key.productId : `t:${title}`;
  const st = stats.find((s) => s.key === pk || (s.productId && "productId" in key && s.productId === key.productId));
  const l = ltvRows[0];
  return {
    buyers,
    curve: curveRows.map((r) => ({ days: n(r.days), eligible: n(r.eligible), again: n(r.again), anyAgain: n(r.anyAgain) })),
    medianDays: st?.median ?? null, p25: st?.p25 ?? null, p75: st?.p75 ?? null, reorders: st?.gaps ?? 0, reliable: st?.reliable ?? false,
    next: nextRows.map((r) => ({ key: String(r.pk), productId: (r.pid as string | null) ?? null, title: String(r.title), customers: n(r.customers), same: Boolean(r.same) })),
    nextBase: n(nextRows[0]?.base),
    ltv: l && n(l.customers) >= 1 ? { customers: n(l.customers), net: n(l.net), orders: n(l.orders), baseCustomers: base.customers, baseNet: base.net, baseOrders: base.orders } : null,
  };
}

/** The same first-year figures for every new customer in the same window, to compare against. */
function ltvBaseline(channels: string[]) {
  return cached(`product-ltv-base:${[...channels].sort().join(",")}`, 60 * 60_000, async () => {
    const ch = Prisma.sql`o."channelKey" IN (${Prisma.join(channels)})`;
    const [r] = await timedQuery<Row>(Prisma.sql`
      WITH c AS (
        SELECT o."customerId" cid, o."processedAt" ts FROM "Order" o
         WHERE o."isFirstOrder" AND o."customerId" IS NOT NULL AND ${live} AND ${ch}
           AND o."processedAt" >= now() - interval '730 days' AND o."processedAt" < now() - interval '365 days'
      )
      SELECT COUNT(DISTINCT c.cid)::int customers, COALESCE(SUM(o."netSales"), 0)::float8 net, COUNT(o.id)::int orders
        FROM c JOIN "Order" o ON o."customerId" = c.cid AND ${live} AND ${ch} AND o."processedAt" >= c.ts AND o."processedAt" < c.ts + interval '365 days'`, 30_000);
    return { customers: n(r?.customers), net: n(r?.net), orders: n(r?.orders) };
  });
}

// ---------------------------------------------------------------- in these dates: who bought, discounts, codes

export async function productMix(key: ProductKey, range: Range, channels: string[]): Promise<RangeMix> {
  if (!channels.length) return { units: 0, newUnits: 0, discUnits: 0, discAmount: 0, grossAmount: 0, codes: [] };
  const b = utcBounds(range);
  const match = lineMatch(key);
  const where = Prisma.sql`${match} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND ${live} AND o."channelKey" IN (${Prisma.join(channels)}) AND l.price > 0`;
  const [[m], codes] = await Promise.all([
    timedQuery<Row>(Prisma.sql`
      SELECT COALESCE(SUM(l.quantity), 0)::int units, COALESCE(SUM(l.quantity) FILTER (WHERE o."isFirstOrder"), 0)::int "newUnits",
             COALESCE(SUM(l.quantity) FILTER (WHERE l.discount > 0), 0)::int "discUnits", COALESCE(SUM(l.discount), 0)::float8 "discAmount", COALESCE(SUM(l.price * l.quantity), 0)::float8 "grossAmount"
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId" WHERE ${where}`),
    timedQuery<Row>(Prisma.sql`
      SELECT upper(c) code, COUNT(DISTINCT o.id)::int orders FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId", unnest(o."discountCodes") c
       WHERE ${where} AND l.discount > 0 GROUP BY 1 ORDER BY 2 DESC LIMIT 5`),
  ]);
  return { units: n(m?.units), newUnits: n(m?.newUnits), discUnits: n(m?.discUnits), discAmount: n(m?.discAmount), grossAmount: n(m?.grossAmount), codes: codes.map((c) => ({ code: String(c.code), orders: n(c.orders) })) };
}

// ---------------------------------------------------------------- 12-month trend (sales ledger)

export type TrendMonth = { month: string; units: number; netSales: number; cogs: number };

export async function productTrend(key: ProductKey, channels: string[]): Promise<TrendMonth[]> {
  if (!channels.length) return [];
  const match = lineMatch(key);
  const rows = await timedQuery<Row>(Prisma.sql`
    SELECT to_char((s."happenedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM') m,
           COALESCE(SUM(s.quantity) FILTER (WHERE s.quantity > 0), 0)::float8 units, SUM(s.gross - s.discounts - s.returns)::float8 net,
           COALESCE(SUM(l."unitCost" * s.quantity) FILTER (WHERE s.quantity > 0), 0)::float8 cogs
      FROM "SaleLine" s JOIN "OrderLine" l ON l.id = s."lineId" JOIN "Order" o ON o.id = s."orderId"
     WHERE ${match} AND NOT o.test AND o."channelKey" IN (${Prisma.join(channels)})
       AND s."happenedAt" >= date_trunc('month', (now() AT TIME ZONE ${STORE_TZ}) - interval '11 months') AT TIME ZONE ${STORE_TZ}
     GROUP BY 1 ORDER BY 1`);
  const by = new Map(rows.map((r) => [String(r.m), r]));
  const out: TrendMonth[] = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const m = d.toISOString().slice(0, 7), r = by.get(m);
    out.push({ month: m, units: n(r?.units), netSales: n(r?.net), cogs: n(r?.cogs) });
  }
  return out;
}

// ---------------------------------------------------------------- top customers (signed-in only)

export type TopCustomer = { id: string; name: string; orders: number; units: number; spent: number; last: string };

export async function productTopCustomers(key: ProductKey, channels: string[]): Promise<TopCustomer[]> {
  if (!channels.length) return [];
  const match = lineMatch(key);
  const rows = await timedQuery<Row>(Prisma.sql`
    SELECT o."customerId" id, COUNT(DISTINCT o.id)::int orders, SUM(l.quantity)::int units, SUM(${lineRev})::float8 spent, MAX(o."processedAt") last
      FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
     WHERE ${match} AND o."customerId" IS NOT NULL AND ${live} AND o."channelKey" IN (${Prisma.join(channels)}) AND l.price > 0
     GROUP BY 1 ORDER BY 3 DESC, 4 DESC LIMIT 10`);
  if (!rows.length) return [];
  const names = await timedQuery<Row>(Prisma.sql`SELECT id, "firstName", "lastName", email FROM "Customer" WHERE id IN (${Prisma.join(rows.map((r) => String(r.id)))})`);
  const nm = new Map(names.map((c) => [String(c.id), [c.firstName, c.lastName].filter(Boolean).join(" ") || (c.email as string | null) || "Customer"]));
  return rows.map((r) => ({ id: String(r.id), name: nm.get(String(r.id)) ?? "Customer", orders: n(r.orders), units: n(r.units), spent: n(r.spent), last: (r.last as Date).toISOString() }));
}
