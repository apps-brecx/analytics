// Data checks: the dashboard's stored numbers against each source, asked for separately
// from the syncs. Totals by month (Shopify's sales report, Meta's account totals), the
// page functions themselves (the Summary cards, Products, Customers), and random samples
// compared field by field (orders against Shopify, ads against Meta, label costs against
// Veeqo, order costs against Inventory Hub). Plus whether each connection works.
// Results are stored in Setting "data_checks" and shown on Data health.
import { touchpointGap } from "./touchpoints";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { hubCreds, metaCreds, shopifyCreds, veeqoKey, klaviyoAuth, googleCreds, tiktokCreds } from "./connect/creds";
import { lineUnitCost } from "./costs";
import { customerSummary } from "./customers";
import { labelGap, labelPrice, labelsStopped, orderCogs, productCogs } from "./integrations/inventoryHub";
import { klaviyoAccountName, klaviyoCampaignTotals } from "./integrations/klaviyo";
import { metaAccountMonthly, metaAccountsStatus, metaAdTotals } from "./integrations/meta";
import { ORDER_MAP_VERSION, fillOrderVisits, shopifyGql } from "./integrations/shopify";
import { attributeOrders } from "./jobs/attribution";
import { linkOrderVisits } from "./live/order";
import { rereadShopifySpend, shopifySpendMonths } from "./integrations/shopify-spend";
import { rereadShopifyEmail, shopifyEmailMonths } from "./integrations/shopify-email";
import { DIRECT, veeqoOrderLabels } from "./integrations/veeqo";
import { storeAgg } from "./metrics";
import { productTable } from "./products";
import { productEconomics } from "./product-insights";
import { dailyHome } from "./home-data";
import { includedChannels, liveData } from "./site/live";
import { attributionTable } from "./attribution-report";
import { allChannels as channelPages } from "./marketing";
import { orderPaths } from "./journeys";
import { dueToReorder } from "./reorder";
import { creatives } from "./creative";
import { adDetail } from "./records";
import { verdict } from "./ad-verdict";
import { CHANNEL_PAGES } from "./marketing-links";
import { adTable, channelCredits } from "./marketing";
import { googleAccessToken, search as googleSearch } from "./integrations/google";
import { ltvCustomers } from "./ltv";
import { trackingDropped, trackingVolume, type SiteTagCheck } from "./site-tag";
import { HUMAN } from "./site/common";
import { MARKETPLACES } from "./product-insights";
import { creditMissingOrders, fixOrderPositions, ordersDifferingFromShopify, reCostOrders, reReadOrders, rePullGoogle, rePullMeta } from "./repair";
import { addDayKey, STORE_TZ, todayKey } from "./tz";

/** unit "pct": a share in percent checked against a limit (theirs = the limit; ok says which side it must be on). */
export type Check = { area: string; label: string; period: string; unit: "money" | "int" | "pct"; ours: number; theirs: number; ok: boolean };
export type Connection = { name: string; ok: boolean; detail: string };
export type CheckRun = { ranAt: string; note: string | null; checks: Check[]; errors: Record<string, string>; connections?: Connection[]; areas?: Record<string, string>; /** What was corrected from the source before the checks ran again. */ repairs?: string[] };

const r2 = (x: number) => Math.round(x * 100) / 100;
/** Money matches within a cent per thousand dollars (rounding); counts must be equal. */
export function matches(unit: Check["unit"], ours: number, theirs: number, slack = 0.00001): boolean {
  if (unit === "int") return Math.round(ours) === Math.round(theirs);
  if (unit === "pct") return Math.abs(ours - theirs) < 0.05;
  return Math.abs(ours - theirs) <= Math.max(0.01, Math.abs(theirs) * slack) + 1e-9;
}
const check = (area: string, label: string, period: string, unit: Check["unit"], ours: number, theirs: number, slack?: number): Check =>
  ({ area, label, period, unit, ours: r2(ours), theirs: r2(theirs), ok: matches(unit, ours, theirs, slack) });

/** Order lines as "sku x quantity", sorted, so two orders' items can be compared as a whole. */
export function lineKey(lines: { sku: string | null; quantity: number }[]): string {
  const m = new Map<string, number>();
  for (const l of lines) { const k = (l.sku ?? "").trim().toLowerCase() || "(no sku)"; m.set(k, (m.get(k) ?? 0) + l.quantity); }
  return [...m].filter(([, q]) => q !== 0).sort(([a], [b]) => a.localeCompare(b)).map(([k, q]) => `${k} x${q}`).join(", ");
}

type Ql = { shopifyqlQuery: { parseErrors: string[]; tableData: { rows: Record<string, string>[] } | null } };
async function shopifyql(query: string): Promise<Record<string, string>[]> {
  const d = await shopifyGql<Ql>(`query($q:String!){ shopifyqlQuery(query: $q) { parseErrors tableData { rows } } }`, { q: query });
  if (d.shopifyqlQuery.parseErrors?.length) throw new Error(`ShopifyQL: ${d.shopifyqlQuery.parseErrors.join("; ")}`);
  return d.shopifyqlQuery.tableData?.rows ?? [];
}
const neg = (v: string | undefined) => -Number(v ?? 0); // Shopify reports discounts and returns as negative amounts; we keep them positive
const monthEnd = (m: string) => { const next = addDayKey(`${m}-28`, 4).slice(0, 7); return addDayKey(`${next}-01`, -1); };
const lastMonths = (n: number) => {
  const out: string[] = [];
  let m = todayKey().slice(0, 7);
  for (let i = 0; i < n; i++) { out.unshift(m); m = addDayKey(`${m}-01`, -1).slice(0, 7); }
  return out;
};
const allChannels = async () => (await prisma.salesChannel.findMany({ select: { key: true } })).map((c) => c.key);

// ---------- Shopify ----------

const MONTHLY: [string, string, Check["unit"], keyof Awaited<ReturnType<typeof storeAgg>>][] = [
  ["orders", "Orders", "int", "orders"], ["gross_sales", "Gross sales", "money", "grossSales"], ["discounts", "Discounts", "money", "discounts"],
  ["returns", "Returns", "money", "returns"], ["net_sales", "Net sales", "money", "netSales"], ["shipping_charges", "Shipping charged", "money", "shippingCharged"],
  ["taxes", "Taxes", "money", "taxes"], ["total_sales", "Total sales", "money", "totalSales"],
];

/** The Summary page's sales cards, as the page computes them (all sales channels), against Shopify's sales report, month by month. */
export async function checkShopifyMonths(): Promise<Check[]> {
  const to = addDayKey(todayKey(), -1), months = lastMonths(13).filter((m) => `${m}-01` <= to);
  const rows = await shopifyql(`FROM sales SHOW ${MONTHLY.map((m) => m[0]).join(", ")} TIMESERIES month SINCE ${months[0]}-01 UNTIL ${to}`);
  const keys = await allChannels();
  const out: Check[] = [];
  for (const m of months) {
    const theirs = rows.find((r) => String(r.month).startsWith(m)) ?? {};
    const end = monthEnd(m) < to ? monthEnd(m) : to;
    const ours = await storeAgg({ from: `${m}-01`, to: end }, keys);
    for (const [k, label, unit, field] of MONTHLY) {
      out.push(check("Shopify: Summary cards by month", label, m, unit, Number(ours[field] ?? 0), k === "discounts" || k === "returns" ? neg(theirs[k]) : Number(theirs[k] ?? 0)));
    }
  }
  return out;
}

const SPEND_AREA = "Shopify: Shop Campaigns and Shopify Email cost by month";
/** The costs Shopify bills for its own ads and emails, against Shopify's reports. Days are stored in whole cents, hence the dollar of slack. */
export async function checkShopifySpend(): Promise<Check[]> {
  const to = addDayKey(todayKey(), -1), from = `${lastMonths(13).find((m) => `${m}-01` <= to)}-01`;
  return (await shopifySpendMonths(from, to)).map((m) => ({ ...check(SPEND_AREA, m.label, m.month, "money", m.ours, m.theirs), ok: Math.abs(m.ours - m.theirs) <= 1 }));
}

const EMAIL_AREA = "Shopify: Shopify Email sends, opens and clicks by month";
const EMAIL_LABEL = { recipients: "Sends", opens: "Opens", clicks: "Clicks", unsubscribes: "Unsubscribes" };
/** What Shopify Email sent and how people reacted, against Shopify's report. Opens and clicks still trickle in for days already read, hence the slack. */
export async function checkShopifyEmail(): Promise<Check[]> {
  const to = addDayKey(todayKey(), -1), from = `${lastMonths(13).find((m) => `${m}-01` <= to)}-01`;
  return (await shopifyEmailMonths(from, to)).map((m) => ({ ...check(EMAIL_AREA, EMAIL_LABEL[m.metric], m.month, "int", m.ours, m.theirs), ok: Math.abs(m.ours - m.theirs) <= Math.max(20, m.theirs * 0.01) }));
}

/** Orders and net sales per sales channel, this month and last, against Shopify's sales report by channel. */
export async function checkShopifyChannels(): Promise<Check[]> {
  const to = addDayKey(todayKey(), -1), out: Check[] = [];
  for (const m of lastMonths(2)) {
    const from = `${m}-01`, end = monthEnd(m) < to ? monthEnd(m) : to;
    if (from > end) continue;
    const theirs = await shopifyql(`FROM sales SHOW orders, net_sales GROUP BY sales_channel SINCE ${from} UNTIL ${end}`);
    const ours = await prisma.$queryRaw<{ name: string; sample: string; orders: number; net: unknown }[]>`
      SELECT o."channelName" name, MIN(o.id) sample, COUNT(*) FILTER (WHERE e.counted)::int orders, SUM(e.gross - e.discounts - e.returns) net
        FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
       WHERE NOT o.test AND ((e."happenedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})::date BETWEEN ${from}::date AND ${end}::date
       GROUP BY 1`;
    // Our channel names come from each order's attribution; Shopify's report names the app. Learn the pairing from one order per channel.
    const ids = ours.map((r) => r.sample).filter((x) => /^\d+$/.test(x));
    const names = ids.length ? await shopifyql(`FROM sales SHOW orders WHERE order_id IN (${ids.join(", ")}) GROUP BY order_id, sales_channel SINCE 2019-01-01 UNTIL ${todayKey()}`) : [];
    const shopName = new Map(names.map((r) => [String(r.order_id), String(r.sales_channel).trim()]));
    const byShop = new Map<string, { orders: number; net: number; ours: string[] }>();
    for (const r of ours) {
      const k = shopName.get(r.sample) ?? r.name.trim();
      const cur = byShop.get(k) ?? { orders: 0, net: 0, ours: [] };
      cur.orders += r.orders; cur.net += Number(r.net ?? 0); cur.ours.push(r.name);
      byShop.set(k, cur);
    }
    // Shopify's report can split one of our channels (e.g. a draft order made in the Shopify phone app is "Draft Orders"
    // on the order but "Shopify Mobile for Android" in the report). For a report channel none of ours paired with,
    // look up its orders and fold it into the channel we file them under, so the pair is compared as one.
    const theirsBy = new Map<string, { orders: number; net: number; names: string[] }>();
    for (const t of theirs) theirsBy.set(String(t.sales_channel).trim(), { orders: Number(t.orders ?? 0), net: Number(t.net_sales ?? 0), names: [String(t.sales_channel).trim()] });
    for (const [k, t] of [...theirsBy]) {
      if (byShop.has(k)) continue;
      const rows = await shopifyql(`FROM sales SHOW orders WHERE sales_channel = '${k.replace(/'/g, "\\'")}' GROUP BY order_id SINCE ${from} UNTIL ${end} LIMIT 50`).catch(() => []);
      const oids = rows.map((r) => String(r.order_id)).filter((x) => /^\d+$/.test(x));
      const mine = oids.length ? [...new Set((await prisma.order.findMany({ where: { id: { in: oids } }, select: { channelName: true } })).map((o) => o.channelName))] : [];
      const host = mine.length === 1 ? [...byShop].find(([, v]) => v.ours.includes(mine[0]))?.[0] : undefined;
      const h = host ? theirsBy.get(host) : undefined;
      if (!host || !h) continue;
      h.orders += t.orders; h.net += t.net; h.names.push(k);
      theirsBy.delete(k);
    }
    for (const [k, t] of theirsBy) {
      const o = byShop.get(k);
      const shown = t.names.join(" + ");
      const label = o && (o.ours.length > 1 || o.ours[0] !== shown) ? `${shown} (ours: ${o.ours.join(" + ")})` : shown;
      out.push(check("Shopify: sales channels", `${label}: orders`, m, "int", o?.orders ?? 0, t.orders));
      out.push(check("Shopify: sales channels", `${label}: net sales`, m, "money", o?.net ?? 0, t.net));
      byShop.delete(k);
    }
    for (const [k, o] of byShop) if (o.orders || Math.abs(o.net) >= 0.01) {
      out.push(check("Shopify: sales channels", `${k}: orders (not in Shopify's report)`, m, "int", o.orders, 0));
    }
  }
  return out;
}

type ShopOrder = { id: string; legacyResourceId: string; name: string; test: boolean; cancelledAt: string | null; attribution: { displayName: string } | null; sourceName: string | null;
  lineItems: { nodes: { sku: string | null; quantity: number; isGiftCard: boolean }[] } };

/** Random orders compared field by field with Shopify: sales figures, items, channel and cancellation. */
export async function checkOrderSample(size = 25): Promise<{ checks: Check[]; note: string }> {
  // Recent orders weigh more (they are what people look at), plus a spread over all history.
  const pick = async (recent: boolean, n: number) => (await prisma.$queryRaw<{ id: string }[]>`
    SELECT o.id FROM "Order" o WHERE NOT o.test ${recent ? Prisma.sql`AND o."processedAt" >= now() - interval '30 days'` : Prisma.empty}
       AND NOT EXISTS (SELECT 1 FROM "SaleEntry" e WHERE e."orderId" = o.id AND e.id LIKE 'seed-%')
       AND NOT EXISTS (SELECT 1 FROM "SaleLine" e WHERE e."orderId" = o.id AND e.id LIKE 'seed-%')
     ORDER BY random() LIMIT ${n}`).map((r) => r.id);
  const ids = [...new Set([...(await pick(true, Math.ceil(size * 0.6))), ...(await pick(false, size))])].slice(0, size);
  if (!ids.length) return { checks: [], note: "no orders to sample yet" };

  const [ql, nodes, ours, lines, saleLines] = await Promise.all([
    shopifyql(`FROM sales SHOW gross_sales, discounts, returns, net_sales, shipping_charges, taxes, total_sales, net_items_sold WHERE order_id IN (${ids.join(", ")}) GROUP BY order_id, sales_channel SINCE 2019-01-01 UNTIL ${todayKey()}`),
    shopifyGql<{ nodes: (ShopOrder | null)[] }>(`query($ids:[ID!]!){ nodes(ids:$ids){ ... on Order { id legacyResourceId name test cancelledAt sourceName attribution { displayName } lineItems(first: 100) { nodes { sku quantity isGiftCard } } } } }`,
      { ids: ids.map((i) => `gid://shopify/Order/${i}`) }).then((d) => d.nodes.filter((x): x is ShopOrder => !!x)),
    prisma.$queryRaw<{ id: string; name: string; channel: string; cancelled: boolean; gross: unknown; discounts: unknown; returns: unknown; shipping: unknown; taxes: unknown; total: unknown }[]>`
      SELECT o.id, o.name, o."channelName" channel, o."cancelledAt" IS NOT NULL cancelled, SUM(e.gross) gross, SUM(e.discounts) discounts, SUM(e.returns) returns,
             SUM(e.shipping) shipping, SUM(e.taxes) taxes, SUM(e.gross - e.discounts - e.returns + e.shipping + e.taxes + e.other) total
        FROM "Order" o LEFT JOIN "SaleEntry" e ON e."orderId" = o.id WHERE o.id IN (${Prisma.join(ids)}) GROUP BY o.id`,
    prisma.orderLine.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, sku: true, quantity: true } }),
    prisma.$queryRaw<{ orderId: string; units: number }[]>`SELECT "orderId", SUM(quantity)::int units FROM "SaleLine" WHERE "orderId" IN (${Prisma.join(ids)}) GROUP BY 1`,
  ]);
  const out: Check[] = [];
  const area = `Shopify: ${ids.length} random orders, field by field`;
  for (const o of ours) {
    const t = ql.filter((r) => String(r.order_id) === o.id);
    const sum = (k: string) => t.reduce((a, r) => a + Number(r[k] ?? 0), 0);
    const n = nodes.find((x) => x.legacyResourceId === o.id);
    const p = o.name;
    if (!n) { out.push(check(area, `${p}: found in Shopify`, "", "int", 1, 0)); continue; }
    if (t.length) {
      out.push(check(area, `${p}: gross sales`, "", "money", Number(o.gross ?? 0), sum("gross_sales")));
      out.push(check(area, `${p}: discounts`, "", "money", Number(o.discounts ?? 0), -sum("discounts")));
      out.push(check(area, `${p}: returns`, "", "money", Number(o.returns ?? 0), -sum("returns")));
      out.push(check(area, `${p}: shipping`, "", "money", Number(o.shipping ?? 0), sum("shipping_charges")));
      out.push(check(area, `${p}: taxes`, "", "money", Number(o.taxes ?? 0), sum("taxes")));
      out.push(check(area, `${p}: total sales`, "", "money", Number(o.total ?? 0), sum("total_sales")));
      out.push(check(area, `${p}: units sold less returned`, "", "int", saleLines.find((s) => s.orderId === o.id)?.units ?? 0, sum("net_items_sold")));
    }
    const mine = lineKey(lines.filter((l) => l.orderId === o.id)), theirs = lineKey(n.lineItems.nodes.filter((l) => !l.isGiftCard));
    out.push({ area, label: `${p}: items (${theirs || "none"})`, period: mine === theirs ? "" : `ours: ${mine || "none"}`, unit: "int", ours: mine === theirs ? 1 : 0, theirs: 1, ok: mine === theirs });
    const ch = n.attribution?.displayName || (n.sourceName === "web" ? "Online Store" : n.sourceName === "shopify_draft_order" ? "Draft Orders" : n.sourceName || "Unknown");
    out.push({ area, label: `${p}: sales channel ${ch}`, period: o.channel === ch ? "" : `ours: ${o.channel}`, unit: "int", ours: o.channel === ch ? 1 : 0, theirs: 1, ok: o.channel === ch });
    out.push(check(area, `${p}: cancelled`, "", "int", o.cancelled ? 1 : 0, n.cancelledAt ? 1 : 0));
  }
  const skipped = ids.length - ours.length;
  return { checks: out, note: `${ids.length} orders picked at random (${Math.ceil(size * 0.6)} from the last 30 days)${skipped ? `, ${skipped} not found in our data` : ""}` };
}

/** The Products page for last month (all channels), against Shopify's sales by product, for Shopify's top 30. */
export async function checkProducts(): Promise<Check[]> {
  const m = lastMonths(2)[0], from = `${m}-01`, to = monthEnd(m);
  const theirs = await shopifyql(`FROM sales SHOW net_items_sold, gross_sales, discounts, returns, net_sales GROUP BY product_title SINCE ${from} UNTIL ${to} ORDER BY gross_sales DESC LIMIT 30`);
  const rows = await productTable({ from, to }, await allChannels());
  const byTitle = new Map<string, { units: number; gross: number; discounts: number; returns: number; net: number }>();
  for (const r of rows) {
    const k = r.title.trim().toLowerCase(), c = byTitle.get(k) ?? { units: 0, gross: 0, discounts: 0, returns: 0, net: 0 };
    c.units += r.units; c.gross += r.gross; c.discounts += r.discounts; c.returns += r.returns; c.net += r.revenue;
    byTitle.set(k, c);
  }
  const out: Check[] = [];
  for (const t of theirs) {
    const title = String(t.product_title ?? "").trim(), o = byTitle.get(title.toLowerCase());
    if (!title) continue;
    const a = "Products page vs Shopify's sales by product";
    out.push(check(a, `${title}: units`, m, "int", o?.units ?? 0, Number(t.net_items_sold ?? 0)));
    out.push(check(a, `${title}: gross sales`, m, "money", o?.gross ?? 0, Number(t.gross_sales ?? 0)));
    out.push(check(a, `${title}: discounts`, m, "money", o?.discounts ?? 0, neg(t.discounts)));
    out.push(check(a, `${title}: returns`, m, "money", o?.returns ?? 0, neg(t.returns)));
    out.push(check(a, `${title}: net sales`, m, "money", o?.net ?? 0, Number(t.net_sales ?? 0)));
  }
  return out;
}

/** The Customers page's new and returning customers (all channels), against Shopify, last month and this month. */
export async function checkCustomers(): Promise<Check[]> {
  const to = addDayKey(todayKey(), -1), keys = await allChannels(), out: Check[] = [];
  for (const m of lastMonths(2)) {
    const from = `${m}-01`, end = monthEnd(m) < to ? monthEnd(m) : to;
    if (from > end) continue;
    const t = await shopifyql(`FROM sales SHOW customers GROUP BY new_or_returning_customer SINCE ${from} UNTIL ${end}`);
    const s = await customerSummary({ from, to: end }, keys);
    const get = (k: string) => Number(t.find((r) => String(r.new_or_returning_customer).toLowerCase() === k)?.customers ?? 0);
    out.push(check("Customers page vs Shopify", "New customers", m, "int", s.newCustomers, get("new")));
    out.push(check("Customers page vs Shopify", "Returning customers", m, "int", s.returning, get("returning")));
  }
  return out;
}

// ---------- Meta ----------

/** Each ad account, each month: Meta's account totals against the ad-by-day rows we stored. */
export async function checkMeta(): Promise<Check[]> {
  const { token, accounts } = await metaCreds();
  if (!token || !accounts.length) return [];
  const to = addDayKey(todayKey(), -1);
  const from = `${addDayKey(`${to.slice(0, 7)}-01`, -360).slice(0, 7)}-01`;
  const theirs = await metaAccountMonthly(from, to);
  const ours = await prisma.$queryRaw<{ accountId: string; month: string; spend: unknown; impressions: unknown; clicks: unknown; purchases: unknown; value: unknown }[]>`
    SELECT "accountId", to_char(date, 'YYYY-MM') AS month, SUM(spend) spend, SUM(impressions) impressions, SUM(clicks) clicks, SUM("platPurchases") purchases, SUM("platValue") value
      FROM "AdStatDaily" WHERE platform = 'meta' AND date >= ${new Date(from)} AND date <= ${new Date(to)} GROUP BY 1, 2`;
  const keys = new Set([...theirs.map((r) => `${r.accountId}|${r.month}`), ...ours.map((r) => `${r.accountId}|${r.month}`)]);
  const out: Check[] = [];
  for (const k of [...keys].sort()) {
    const [acct, month] = k.split("|");
    const t = theirs.find((r) => r.accountId === acct && r.month === month), o = ours.find((r) => r.accountId === acct && r.month === month);
    const area = `Meta account ${acct} by month`;
    out.push(check(area, "Spend", month, "money", Number(o?.spend ?? 0), t?.spend ?? 0));
    out.push(check(area, "Impressions", month, "int", Number(o?.impressions ?? 0), t?.impressions ?? 0));
    out.push(check(area, "Link clicks", month, "int", Number(o?.clicks ?? 0), t?.clicks ?? 0));
    // Meta keeps adding late purchases to past days; the hourly refresh re-reads only the last week, so allow 2%.
    out.push(check(area, "Purchases (Meta's claim)", month, "money", Number(o?.purchases ?? 0), t?.purchases ?? 0, 0.02));
    out.push(check(area, "Purchase value (Meta's claim)", month, "money", Number(o?.value ?? 0), t?.value ?? 0, 0.02));
  }
  return out;
}

/** 20 random ads that spent in the last 30 days: our stored totals against Meta's for each ad. */
export async function checkMetaAds(): Promise<{ checks: Check[]; note: string }> {
  const { token, accounts } = await metaCreds();
  if (!token || !accounts.length) return { checks: [], note: "" };
  const to = addDayKey(todayKey(), -1), from = addDayKey(to, -29);
  const ads = await prisma.$queryRaw<{ adId: string; name: string | null; spend: unknown; impressions: unknown; clicks: unknown; purchases: unknown; value: unknown }[]>`
    WITH pick AS (SELECT "adId" FROM "AdStatDaily" WHERE platform = 'meta' AND date >= ${new Date(from)} AND date <= ${new Date(to)} AND "adId" IS NOT NULL
                   GROUP BY 1 HAVING SUM(spend) > 0 ORDER BY random() LIMIT 20)
    SELECT s."adId", MAX(a.name) name, SUM(s.spend) spend, SUM(s.impressions) impressions, SUM(s.clicks) clicks, SUM(s."platPurchases") purchases, SUM(s."platValue") value
      FROM "AdStatDaily" s JOIN pick USING ("adId") LEFT JOIN "AdEntity" a ON a.id = 'meta:ad:' || s."adId"
     WHERE s.platform = 'meta' AND s.date >= ${new Date(from)} AND s.date <= ${new Date(to)} GROUP BY 1`;
  if (!ads.length) return { checks: [], note: "" };
  const theirs = await metaAdTotals(ads.map((a) => a.adId), from, to);
  const out: Check[] = [], area = `Meta: ${ads.length} random ads, last 30 days`, period = `${from} to ${to}`;
  for (const a of ads) {
    const t = theirs.find((x) => x.adId === a.adId), p = (a.name ?? a.adId).slice(0, 60);
    out.push(check(area, `${p}: spend`, period, "money", Number(a.spend ?? 0), t?.spend ?? 0));
    out.push(check(area, `${p}: impressions`, period, "int", Number(a.impressions ?? 0), t?.impressions ?? 0));
    out.push(check(area, `${p}: link clicks`, period, "int", Number(a.clicks ?? 0), t?.clicks ?? 0));
    out.push(check(area, `${p}: purchases (Meta's claim)`, period, "money", Number(a.purchases ?? 0), t?.purchases ?? 0, 0.02));
    out.push(check(area, `${p}: purchase value (Meta's claim)`, period, "money", Number(a.value ?? 0), t?.value ?? 0, 0.02));
  }
  // For an ad whose spend or impressions differ, find the days that differ, so the cause can be traced.
  const off = ads.filter((a) => { const t = theirs.find((x) => x.adId === a.adId); return !t || !matches("money", Number(a.spend ?? 0), t.spend) || Math.round(Number(a.impressions ?? 0)) !== Math.round(t.impressions); }).slice(0, 3);
  const notes: string[] = [];
  if (off.length) {
    const days = await metaAdTotals(off.map((a) => a.adId), from, to, true);
    const mine = await prisma.$queryRaw<{ adId: string; day: string; spend: unknown; impressions: unknown }[]>`
      SELECT "adId", to_char(date, 'YYYY-MM-DD') AS day, SUM(spend) spend, SUM(impressions) impressions FROM "AdStatDaily"
       WHERE platform = 'meta' AND "adId" IN (${Prisma.join(off.map((a) => a.adId))}) AND date >= ${new Date(from)} AND date <= ${new Date(to)} GROUP BY 1, 2`;
    for (const a of off) {
      const ds = new Set([...days.filter((d) => d.adId === a.adId).map((d) => d.date), ...mine.filter((m) => m.adId === a.adId).map((m) => m.day)]);
      const diffs: string[] = [];
      for (const d of [...ds].sort()) {
        const t = days.find((x) => x.adId === a.adId && x.date === d), m = mine.find((x) => x.adId === a.adId && x.day === d);
        const ms = Number(m?.spend ?? 0), mi = Number(m?.impressions ?? 0), ts = t?.spend ?? 0, ti = t?.impressions ?? 0;
        if (!matches("money", ms, ts) || Math.round(mi) !== Math.round(ti)) diffs.push(`${d} ours $${ms.toFixed(2)}/${mi} impr, Meta $${ts.toFixed(2)}/${ti}`);
      }
      if (!diffs.length) {
        // Every day matches Meta's own daily figures; only Meta's total for the whole range disagrees with the sum of
        // its own days (Meta drops some late impressions from range totals). Our numbers are right: compare with Meta's days.
        const ts = days.filter((d) => d.adId === a.adId), p = (a.name ?? a.adId).slice(0, 60);
        const sum = (k: "spend" | "impressions") => ts.reduce((x, d) => x + (d[k] ?? 0), 0);
        for (const c of out) {
          if (c.label === `${p}: spend`) Object.assign(c, { theirs: r2(sum("spend")), ok: matches("money", c.ours, sum("spend")), label: `${p}: spend (vs Meta's daily figures)` });
          if (c.label === `${p}: impressions`) Object.assign(c, { theirs: sum("impressions"), ok: matches("int", c.ours, sum("impressions")), label: `${p}: impressions (vs Meta's daily figures)` });
        }
      }
      notes.push(`ad ${a.adId}: ${diffs.length ? diffs.slice(0, 5).join("; ") : "every day matches Meta's own daily figures; Meta's total for the whole range is lower than the sum of its own days, so the days are used"}`);
    }
  }
  return { checks: out, note: `${ads.length} ads picked at random that spent in the last 30 days.${notes.length ? ` Days that differ: ${notes.join(" | ")}` : ""}` };
}

// ---------- Google Ads: single ads against Google's own report ----------

/** 20 random Google ads (Search, Shopping, Display...) that spent in the last 30 days: our spend, impressions and clicks vs Google's. */
export async function checkGoogleAds(): Promise<{ checks: Check[]; note: string }> {
  const c = await googleCreds();
  if (!c.refreshToken || !c.customerIds.length) return { checks: [], note: "" };
  const to = addDayKey(todayKey(), -1), from = addDayKey(to, -29);
  const ads = await prisma.$queryRaw<{ adId: string; accountId: string; name: string | null; spend: unknown; impressions: unknown; clicks: unknown }[]>`
    WITH pick AS (SELECT "adId" FROM "AdStatDaily" WHERE platform = 'google' AND date >= ${new Date(from)} AND date <= ${new Date(to)} AND "adId" IS NOT NULL
                   GROUP BY 1 HAVING SUM(spend) > 0 ORDER BY random() LIMIT 20)
    SELECT s."adId", MAX(s."accountId") "accountId", MAX(a.name) name, SUM(s.spend) spend, SUM(s.impressions) impressions, SUM(s.clicks) clicks
      FROM "AdStatDaily" s JOIN pick USING ("adId") LEFT JOIN "AdEntity" a ON a.platform = 'google' AND a.level = 'ad' AND a."externalId" = s."adId"
     WHERE s.platform = 'google' AND s.date >= ${new Date(from)} AND s.date <= ${new Date(to)} GROUP BY 1`;
  if (!ads.length) return { checks: [], note: "" };
  const token = await googleAccessToken(c);
  const theirs = new Map<string, { spend: number; impressions: number; clicks: number }>();
  for (const acct of [...new Set(ads.map((a) => a.accountId))]) {
    const ids = ads.filter((a) => a.accountId === acct).map((a) => a.adId).filter((x) => /^\d+$/.test(x));
    if (!ids.length) continue;
    const rows = await googleSearch(c, acct.replace(/-/g, ""), token, `SELECT ad_group_ad.ad.id, metrics.cost_micros, metrics.impressions, metrics.clicks
      FROM ad_group_ad WHERE segments.date BETWEEN '${from}' AND '${to}' AND ad_group_ad.ad.id IN (${ids.join(",")})`);
    for (const r of rows) {
      const id = String((r.adGroupAd as { ad?: { id?: string } })?.ad?.id ?? ""), m = r.metrics as Record<string, unknown>;
      const t = theirs.get(id) ?? { spend: 0, impressions: 0, clicks: 0 };
      t.spend += Number(m?.costMicros ?? 0) / 1e6; t.impressions += Number(m?.impressions ?? 0); t.clicks += Number(m?.clicks ?? 0);
      theirs.set(id, t);
    }
  }
  const out: Check[] = [], area = `Google Ads: ${ads.length} random ads, last 30 days`, period = `${from} to ${to}`;
  for (const a of ads) {
    const t = theirs.get(a.adId), p = (a.name ?? a.adId).slice(0, 60);
    out.push(check(area, `${p}: spend`, period, "money", Number(a.spend ?? 0), t?.spend ?? 0));
    out.push(check(area, `${p}: impressions`, period, "int", Number(a.impressions ?? 0), t?.impressions ?? 0));
    out.push(check(area, `${p}: clicks`, period, "int", Number(a.clicks ?? 0), t?.clicks ?? 0));
  }
  return { checks: out, note: `${ads.length} ads picked at random that spent in the last 30 days (Performance Max asset groups are checked through the campaign totals).` };
}

// ---------- Klaviyo (Klaviyo's report allows few calls a day: checked once a day) ----------

export async function checkKlaviyo(): Promise<Check[] | null> {
  const last = await prisma.setting.findUnique({ where: { key: "data_checks_klaviyo" } });
  if (last && Date.now() - new Date(last.updatedAt).getTime() < 20 * 3600_000) return null; // keep yesterday's result
  const to = addDayKey(todayKey(), -1), from = addDayKey(to, -89);
  const theirs = await klaviyoCampaignTotals(from, to);
  const ids = theirs.map((t) => t.id);
  const ours = ids.length ? await prisma.$queryRaw<{ id: string; name: string | null; recipients: unknown; opens: unknown; clicks: unknown; orders: unknown; value: unknown }[]>`
    SELECT "externalId" id, MAX(name) name, SUM(recipients) recipients, SUM(opens) opens, SUM(clicks) clicks, SUM("platOrders") orders, SUM("platRevenue") value
      FROM "EmailStatDaily" WHERE source = 'klaviyo' AND kind = 'campaign' AND "externalId" IN (${Prisma.join(ids)}) GROUP BY 1` : [];
  const out: Check[] = [], area = "Klaviyo campaigns, last 90 days", period = `${from} to ${to}`;
  for (const t of theirs) {
    const o = ours.find((x) => x.id === t.id), p = (o?.name ?? t.id).slice(0, 60);
    out.push(check(area, `${p}: recipients`, period, "int", Number(o?.recipients ?? 0), t.recipients));
    out.push(check(area, `${p}: unique opens`, period, "int", Number(o?.opens ?? 0), t.opens));
    out.push(check(area, `${p}: unique clicks`, period, "int", Number(o?.clicks ?? 0), t.clicks));
    out.push(check(area, `${p}: orders (Klaviyo's claim)`, period, "money", Number(o?.orders ?? 0), t.orders, 0.02));
    out.push(check(area, `${p}: order value (Klaviyo's claim)`, period, "money", Number(o?.value ?? 0), t.value, 0.02));
  }
  if (!out.length) out.push(check(area, "Campaigns sent", period, "int", 0, 0));
  return out;
}

// ---------- Inventory Hub and Veeqo ----------

/** True when Inventory Hub lists more of some item on an order than Shopify sold. */
export function hubHasMore(hub: { sku: string; qty: number }[], shopify: { sku: string | null; quantity: number }[]): boolean {
  const left = new Map<string, number>();
  for (const l of shopify) { const k = (l.sku ?? "").toLowerCase(); left.set(k, (left.get(k) ?? 0) + l.quantity); }
  for (const l of hub) { const k = l.sku.toLowerCase(); left.set(k, (left.get(k) ?? 0) - l.qty); }
  return [...left.values()].some((q) => q < 0);
}

/** The last 7 days of orders: Inventory Hub's own cost for each order against the cost we put on it; and every SKU's cost today. */
export async function checkHubCosts(): Promise<{ checks: Check[]; note: string }> {
  if (!(await hubCreds()).url) return { checks: [], note: "" };
  const to = addDayKey(todayKey(), -1), from = addDayKey(to, -6);
  const hub = await orderCogs(from, to, "Shopify");
  const ours = await prisma.order.findMany({
    where: { processedAt: { gte: new Date(new Date(from).getTime() - 2 * 86_400_000), lt: new Date(new Date(to).getTime() + 3 * 86_400_000) }, cancelledAt: null, test: false },
    select: { id: true, name: true, cogs: true, uncostedLines: true, shippingCost: true, shippingSource: true, hubShippingCost: true, lines: { select: { sku: true, price: true, quantity: true } } },
  });
  const byKey = new Map<string, (typeof ours)[number]>();
  for (const o of ours) { byKey.set(o.id, o); byKey.set(o.name, o); byKey.set(o.name.replace(/^#/, ""), o); }
  let n = 0, mine = 0, theirs = 0, same = 0, shipMine = 0, shipTheirs = 0, caseOrders = 0;
  const offOrders: string[] = [], extra: string[] = [];
  for (const h of hub) {
    const o = byKey.get(h.orderId) ?? byKey.get(h.orderId.replace(/^#/, ""));
    if (!o || o.cogs == null) continue;
    // The hub's label figure as we stored it (kept beside Veeqo's own price once Veeqo is read directly).
    const label = o.hubShippingCost ?? (o.shippingSource === DIRECT || o.shippingSource === "rule" ? null : o.shippingCost);
    const theirLabel = labelPrice(h);
    if (theirLabel != null && label != null) { shipMine += Number(label); shipTheirs += theirLabel; }
    if (h.uncostedLines > 0 || o.uncostedLines > 0) continue; // compare orders both sides could cost in full
    // Inventory Hub prices a "-Case-N" SKU per case, while wholesale sells it by the bottle: apply the same
    // per-bottle rule to the hub's own unit costs, so what is compared is the hub's cost data, not that rule.
    const price = new Map(o.lines.map((l) => [(l.sku ?? "").toLowerCase(), Number(l.price)]));
    const hubCog = h.lines.length ? h.lines.reduce((a, l) => a + (l.unitCog == null ? 0 : lineUnitCost(l.sku, price.get(l.sku.toLowerCase()) ?? 0, l.unitCog) * l.qty), 0) : h.cog;
    if (h.lines.some((l) => /-case-\d+$/i.test(l.sku) && l.unitCog != null && lineUnitCost(l.sku, price.get(l.sku.toLowerCase()) ?? 0, l.unitCog) !== l.unitCog)) caseOrders++;
    // An order that was deleted and made again in Shopify can leave its first lines behind in the hub. More bottles there
    // than Shopify sold is not a cost that differs (Shopify is what we follow), so it is named in the note and not compared.
    if (Math.abs(Number(o.cogs) - hubCog) > 0.02 && hubHasMore(h.lines, o.lines)) { extra.push(o.name); continue; }
    n++; mine += Number(o.cogs); theirs += hubCog;
    if (Math.abs(Number(o.cogs) - hubCog) <= 0.02) same++;
    else if (offOrders.length < 5) offOrders.push(`${o.name} ours $${Number(o.cogs).toFixed(2)}, hub $${hubCog.toFixed(2)} (hub SKUs: ${h.lines.map((l) => `${l.sku} x${l.qty} @ ${l.unitCog ?? "none"}`).join(", ").slice(0, 200)})`);
  }
  const period = `${from} to ${to}`, area = "Inventory Hub costs";
  // Every SKU's unit cost today: the hub's figure against the latest one we stored.
  const today = await productCogs(todayKey());
  const hubSku = new Map<string, number>();
  for (const p of today.products) if (p.unitCost > 0) hubSku.set(p.sku.toLowerCase(), p.unitCost);
  for (const l of today.listings) if (l.unitCost > 0) hubSku.set(l.sku.toLowerCase(), l.unitCost);
  const stored = await prisma.$queryRaw<{ sku: string; cost: number }[]>`
    SELECT DISTINCT ON (lower(sku)) lower(sku) sku, cost::float8 cost FROM "UnitCost" WHERE source = 'inventory-hub' ORDER BY lower(sku), "effectiveFrom" DESC`;
  const st = new Map(stored.map((r) => [r.sku, r.cost]));
  let skuSame = 0;
  for (const [sku, c] of hubSku) if (st.has(sku) && Math.round(st.get(sku)! * 1e4) === Math.round(c * 1e4)) skuSame++;
  const more = extra.length ? ` Inventory Hub holds more items than Shopify sold for ${extra.join(", ")}; ours follows Shopify.` : "";
  return { note: (offOrders.length ? `Orders that differ: ${offOrders.join(" | ")}` : "Last 7 days of Shopify orders, compared order by order.") + more, checks: [
    check(area, `COGS of ${n.toLocaleString("en-US")} fully costed orders${caseOrders ? ` (${caseOrders} wholesale orders' case SKUs costed per bottle on both sides)` : ""}`, period, "money", mine, theirs, 0.005),
    check(area, "Orders whose COGS equals the hub's to the cent", period, "int", same, n),
    check(area, "Inventory Hub's shipping label cost of the matched orders", period, "money", shipMine, shipTheirs),
    check(area, "SKUs whose stored unit cost equals the hub's today", todayKey(), "int", skuSame, hubSku.size),
  ] };
}

/** 15 random orders with a label read from Veeqo in the last 30 days: the label cost we show against Veeqo's order now. */
export async function checkVeeqo(): Promise<Check[]> {
  if (!(await veeqoKey())) return [];
  const rows = await prisma.$queryRaw<{ id: string; name: string; cost: unknown; veeqo: string }[]>`
    SELECT o.id, o.name, o."shippingCost" cost, MIN(l."veeqoOrderId") veeqo FROM "Order" o JOIN "ShippingLabel" l ON l."orderId" = o.id
     WHERE o."shippingSource" = ${DIRECT} AND o."processedAt" >= now() - interval '30 days' GROUP BY o.id ORDER BY random() LIMIT 15`;
  const out: Check[] = [], area = `Veeqo: ${rows.length} random orders' label cost`;
  for (const r of rows) {
    const labels = await veeqoOrderLabels(r.veeqo);
    const cost = labels.filter((l) => l.cost != null && (!l.currency || l.currency === "USD")).reduce((a, l) => a + (l.cost ?? 0), 0);
    out.push(check(area, `${r.name}: label cost (${labels.length} label${labels.length === 1 ? "" : "s"} in Veeqo)`, "", "money", Number(r.cost ?? 0), cost));
  }
  return out;
}

// ---------- Our own pages: filters applied, pages agreeing with each other ----------

const sumOf = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((a, r) => a + (f(r) || 0), 0);
const seriesSum = (d: { series: Record<string, number[]> }, k: string) => sumOf(d.series[k] ?? [], (x) => x);

/**
 * With no sales channel picked, every page must show no sales at all. A page that still shows sales is ignoring the
 * "Sales channels" choice at the top (how Live now counted every channel until it was fixed).
 */
export async function checkFiltersApplied(): Promise<{ checks: Check[]; note: string }> {
  const to = addDayKey(todayKey(), -1), range = { from: addDayKey(to, -6), to }, none: string[] = [];
  const area = "Our pages: the Sales channels choice is applied", period = `${range.from} to ${to}`;
  const opts = { range, channels: none, model: "house", window: 30 };
  const [agg, home, prods, cust, live, credit, pages, paths, due, campaigns, ads, creative, ltv] = await Promise.all([
    storeAgg(range, none), dailyHome(range, none), productTable(range, none), customerSummary(range, none), liveData(none),
    attributionTable({ ...opts, level: "channel" }), channelPages(opts), orderPaths(range, none), dueToReorder(none, { limit: 20 }),
    attributionTable({ ...opts, level: "campaign" }), attributionTable({ ...opts, level: "ad" }), creatives(opts), ltvCustomers(none),
  ]);
  const zero = (page: string, what: string, unit: Check["unit"], v: number) => check(area, `${page}: ${what} with no sales channel picked`, period, unit, v, 0);
  const checks = [
    zero("Home cards", "orders", "int", agg.orders), zero("Home cards", "total sales", "money", agg.totalSales),
    zero("Home chart", "orders", "int", seriesSum(home, "orders")), zero("Home chart", "net sales", "money", seriesSum(home, "netSales")),
    zero("Products", "units", "int", sumOf(prods, (r) => r.units)), zero("Products", "gross sales", "money", sumOf(prods, (r) => r.gross)),
    zero("Customers", "customers", "int", Number(cust.customers ?? 0)),
    zero("Live now", "orders today", "int", live.pace.orders.soFar), zero("Live now", "sales today", "money", live.pace.sales.soFar),
    zero("Live now", "orders listed", "int", live.orders.length), zero("Live now", "usual day's orders", "int", Math.round(live.pace.orders.typicalDay)),
    zero("Attribution", "orders credited", "int", Math.round(sumOf(credit, (r) => r.orders))), zero("Attribution", "revenue credited", "money", sumOf(credit, (r) => r.revenue)),
    zero("Marketing channels", "revenue", "money", sumOf(pages, (r) => r.revenue)),
    zero("Customer paths", "orders", "int", paths.paths.length + paths.unseen),
    zero("Due to reorder", "customers", "int", due.length),
    zero("Attribution (campaigns)", "orders credited", "int", Math.round(sumOf(campaigns, (r) => r.orders))), zero("Attribution (ads)", "revenue credited", "money", sumOf(ads, (r) => r.revenue)),
    zero("Creative", "orders credited", "int", Math.round(sumOf(creative, (r) => r.orders))),
    zero("Lifetime value", "customers", "int", ltv.length),
  ];
  return { checks, note: "Every page that shows sales, asked for the last 7 days with no sales channel picked: all must be zero." };
}

/**
 * The same figure on two pages must be the same number. Uses the sales channels picked for everyone, yesterday and
 * the last 7 days (today too for Live now, which only shows today).
 */
export async function checkPagesAgree(): Promise<{ checks: Check[]; note: string }> {
  const ch = await includedChannels();
  const area = "Our pages agree with each other";
  const out: Check[] = [];
  const y = addDayKey(todayKey(), -1);
  for (const range of [{ from: y, to: y }, { from: addDayKey(y, -6), to: y }]) {
    const period = range.from === range.to ? range.from : `${range.from} to ${range.to}`;
    const [agg, home, cust, credit, orders] = await Promise.all([
      storeAgg(range, ch), dailyHome(range, ch), customerSummary(range, ch),
      attributionTable({ range, channels: ch, model: "house", window: 30, level: "channel" }),
      prisma.$queryRaw<{ n: number; net: unknown }[]>`SELECT COUNT(*)::int n, COALESCE(SUM("netSales"), 0) net FROM "Order"
        WHERE NOT test AND "cancelledAt" IS NULL AND "channelKey" IN (${Prisma.join(ch.length ? ch : ["-"])})
          AND (("processedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})::date BETWEEN ${range.from}::date AND ${range.to}::date`,
    ]);
    for (const [k, label, unit] of [["orders", "orders", "int"], ["netSales", "net sales", "money"], ["totalSales", "total sales", "money"], ["discounts", "discounts", "money"], ["returns", "returns", "money"]] as const) {
      out.push(check(area, `Home chart vs Home cards: ${label}`, period, unit, seriesSum(home, k), Number(agg[k] ?? 0)));
    }
    out.push(check(area, "Customers page vs Home: customers", period, "int", Number(cust.customers ?? 0), agg.customers));
    out.push(check(area, "Customers page vs Home: new customers", period, "int", Number(cust.newCustomers ?? 0), agg.newCustomers));
    out.push(check(area, "Customers page vs Home: returning customers", period, "int", Number(cust.returning ?? 0), agg.returningCustomers));
    // Every order (not cancelled) is credited once in total, to one or more channels, with its net sales.
    out.push(check(area, "Attribution: orders credited vs orders placed", period, "int", sumOf(credit, (r) => r.orders), orders[0]?.n ?? 0));
    out.push(check(area, "Attribution: revenue credited vs net sales of those orders", period, "money", sumOf(credit, (r) => r.revenue), Number(orders[0]?.net ?? 0), 0.0001));
  }
  // The Products list against each top product's own page (its sales and units in the channels picked).
  {
    const range = { from: addDayKey(y, -6), to: y }, period = `${range.from} to ${range.to}`;
    const rows = await productTable(range, ch);
    const known = new Set((await prisma.product.findMany({ where: { id: { in: rows.slice(0, 40).map((r) => r.key) } }, select: { id: true } })).map((p) => p.id));
    const top = rows.filter((r) => known.has(r.key)).slice(0, 5);
    for (const r of top) {
      const e = (await productEconomics({ productId: r.key }, range, "house", 30)).rows.filter((x) => ch.includes(x.channelKey));
      out.push(check(area, `Products list vs product page (${r.title.slice(0, 40)}): net sales`, period, "money", sumOf(e, (x) => x.gross - x.discounts - x.returns), r.revenue));
      out.push(check(area, `Products list vs product page (${r.title.slice(0, 40)}): units`, period, "int", sumOf(e, (x) => x.sold - x.returned), r.units));
    }
  }
  // Ads: every ad platform's credited sales must reach its ads. The stored credit once had no Google ad at all,
  // so every Google ad showed 0 orders while the Google channel had plenty, and $0 ads were called "Winner".
  {
    const range = { from: addDayKey(y, -6), to: y }, period = `${range.from} to ${range.to}`, o = { range, channels: ch, model: "house", window: 30 };
    const [chan, ads] = await Promise.all([attributionTable({ ...o, level: "channel" }), creatives(o)]);
    for (const page of CHANNEL_PAGES.filter((pg) => pg.kind === "ads" && pg.platform)) {
      const plat = page.platform!, mine = ads.filter((r) => r.platform === plat);
      const spend = sumOf(mine, (r) => r.spend);
      if (!spend) continue;
      const credited = chan.find((r) => r.channel === page.channel)?.revenue ?? 0;
      const tied = sumOf(mine, (r) => r.revenue), untied = ads.untied[plat]?.revenue ?? 0;
      out.push(check(area, `Ads page vs Attribution: ${page.label} credited sales (ads + not tied to one ad)`, period, "money", tied + untied, credited, 0.001));
      const chPage = await adTable(page, "ad", o, await channelCredits(page, o), "ran");
      out.push(check(area, `Ads page vs ${page.label} page: sales credited to single ads`, period, "money", tied, sumOf(chPage.filter((r) => r.key !== "(none)" && !r.key.startsWith("text:")), (r) => r.revenue), 0.001));
      // The platform says these ads sold; ours must credit at least one of them when the channel has credited sales.
      const claimed = mine.filter((r) => r.platPurchases >= 1).length, ours = mine.filter((r) => r.orders > 0).length;
      out.push({ area, label: `${page.label}: ads with credited sales (the platform claims sales on ${claimed})`, period, unit: "int", ours, theirs: claimed, ok: claimed < 3 || credited < 100 || ours > 0 });
      // Each ad's own page must show what the Ads page shows for it (top 3 ads by credited sales).
      for (const r of [...mine].sort((x, z) => z.revenue - x.revenue).slice(0, 3)) {
        const d = await adDetail(`${plat}:ad:${r.key}`, range, ch, "house", 30);
        if (d) out.push(check(area, `Ad page vs Ads page (${r.name.slice(0, 40)}): credited sales`, period, "money", d.totals.revenue, r.revenue, 0.001));
      }
      const avg = spend ? sumOf(mine, (r) => r.revenue) / spend : 0;
      out.push(check(area, `${page.label}: ads called "Winner" with no credited sales`, period, "int", mine.filter((r) => verdict(r, avg).tone === "good" && !(r.orders >= 1)).length, 0));
    }
  }
  // Live now's "Orders today" against Home's today (asked twice if an order lands between the two reads).
  for (let i = 0; i < 2; i++) {
    const t = todayKey();
    const [live, agg] = await Promise.all([liveData(ch), storeAgg({ from: t, to: t }, ch)]);
    const a = check(area, "Live now vs Home: orders today", t, "int", live.pace.orders.soFar, agg.orders);
    const b = check(area, "Live now vs Home: total sales today", t, "money", live.pace.sales.soFar, agg.totalSales);
    if ((a.ok && b.ok) || i === 1) { out.push(a, b); break; }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  return { checks: out, note: `The sales channels picked for everyone (${ch.length}). Home's chart and cards, the Customers page, Attribution and Live now must show the same figures.` };
}

// ---------- Order details Shopify fills in after the order ----------

/**
 * Which order this is for the customer ("first order", "3rd order") and where the shopper came from arrive from
 * Shopify a little after the order. Checks nothing was stored as a stand-in: our stored position against the
 * customer's order history, and recent website orders against Shopify's own journey record.
 */
export async function checkOrderDetails(): Promise<{ checks: Check[]; note: string }> {
  const area = "Shopify: details that arrive after the order", notes: string[] = [];
  const bad = await prisma.$queryRaw<{ name: string; stored: number; real: number }[]>`
    SELECT o.name, o."customerOrderIndex" stored,
           (SELECT COUNT(*)::int FROM "Order" p WHERE p."customerId" = o."customerId" AND NOT p.test AND p."processedAt" <= o."processedAt") real
      FROM "Order" o WHERE o."customerId" IS NOT NULL AND NOT o.test AND o."channelKey" <> ALL(${MARKETPLACES}::text[]) AND o."processedAt" >= now() - interval '14 days' AND o."processedAt" < now() - interval '10 minutes'
       AND o."customerOrderIndex" <> (SELECT COUNT(*) FROM "Order" p WHERE p."customerId" = o."customerId" AND NOT p.test AND p."processedAt" <= o."processedAt")
     LIMIT 50`;
  const checks: Check[] = [check(area, "Website orders whose \"Nth order for this customer\" disagrees with the customer's order history (also Shop app, draft and other non-marketplace orders)", "last 14 days", "int", bad.length, 0)];
  if (bad.length) notes.push(`Wrong position: ${bad.slice(0, 5).map((b) => `${b.name} stored ${b.stored}, really ${b.real}`).join("; ")}`);
  const waiting = await prisma.order.count({ where: { visits: { equals: Prisma.AnyNull }, sourceName: "web", test: false, processedAt: { gte: new Date(Date.now() - 3 * 86_400_000), lt: new Date(Date.now() - 6 * 3600_000) } } });
  checks.push(check(area, "Website orders older than 6 hours still without Shopify's visit record", "last 3 days", "int", waiting, 0));

  const sample = await prisma.$queryRaw<{ id: string; name: string; idx: number; landing: string | null; customerId: string | null }[]>`
    SELECT id, name, "customerOrderIndex" idx, "landingSite" landing, "customerId" FROM "Order"
     WHERE "channelKey" = 'online_store' AND NOT test AND "processedAt" >= now() - interval '3 days' AND "processedAt" < now() - interval '30 minutes'
     ORDER BY random() LIMIT 20`;
  if (sample.length) {
    const d = await shopifyGql<{ nodes: ({ legacyResourceId: string; customerJourneySummary: { ready: boolean; customerOrderIndex: number | null; firstVisit: { landingPage: string | null } | null } | null } | null)[] }>(
      `query($ids:[ID!]!){ nodes(ids:$ids){ ... on Order { legacyResourceId customerJourneySummary { ready customerOrderIndex firstVisit { landingPage } } } } }`,
      { ids: sample.map((o) => `gid://shopify/Order/${o.id}`) });
    const got = new Map(d.nodes.filter(Boolean).map((n) => [n!.legacyResourceId, n!.customerJourneySummary]));
    let asked = 0;
    for (const o of sample) {
      const j = got.get(o.id);
      if (!j?.ready) continue; // Shopify is still working on it; nothing to compare yet
      asked++;
      if (o.customerId && j.customerOrderIndex != null) checks.push(check(area, `${o.name}: which order this is for the customer`, "", "int", o.idx, j.customerOrderIndex));
      const theirs = j.firstVisit?.landingPage ? 1 : 0, ours = o.landing ? 1 : 0;
      checks.push({ area, label: `${o.name}: landing page known`, period: ours === theirs ? "" : `Shopify: ${theirs ? j.firstVisit!.landingPage!.slice(0, 80) : "none"}`, unit: "int", ours, theirs, ok: ours === theirs });
    }
    notes.push(`${asked} recent website orders compared with Shopify's journey record`);
  }
  return { checks, note: notes.join(". ") };
}

// ---------- Website tracking ----------

/**
 * Is the store's tracking working: our line on the live theme, event volume against a usual day, share of visits
 * recorded, our visit count against Shopify's, and website orders matched to a visit.
 */
export async function checkTracking(): Promise<{ checks: Check[]; note: string }> {
  const area = "Website tracking", out: Check[] = [], notes: string[] = [];
  const tag = (await prisma.setting.findUnique({ where: { key: "site_tag_check" } }))?.value as SiteTagCheck | undefined;
  if (tag && tag.ok !== null) out.push({ area, label: "Our tracking line is on the live theme (syruvia.com)", period: tag.ok ? "" : tag.detail, unit: "int", ours: tag.ok ? 1 : 0, theirs: 1, ok: tag.ok });
  if (tag) notes.push(`Store page checked ${new Date(tag.at).toISOString().slice(11, 16)} UTC: ${tag.detail}`);

  const v = await trackingVolume();
  const dropped = trackingDropped(v);
  out.push({ area, label: `Events in the last hour as a share of a usual day at this hour (${v.lastHour} vs ${v.usual}); must be at least 30%`, period: "last hour", unit: "pct", ours: v.usual ? v.lastHour / v.usual : 1, theirs: 0.3, ok: !dropped });

  // Recording: visits with at least 3 seconds on the page, in the last 3 hours (until 10 minutes ago).
  const [rec] = await prisma.$queryRaw<{ eng: number; rec: number }[]>`
    SELECT COUNT(*)::int eng, COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "Replay" r WHERE r."sessionId" = s.id))::int rec
      FROM "WebSession" s WHERE s."startedAt" >= now() - interval '190 minutes' AND s."startedAt" < now() - interval '10 minutes' AND s."engagedMs" >= 3000 AND ${HUMAN}`;
  const replay = (await prisma.setting.findUnique({ where: { key: "replay_config" } }))?.value as { enabled?: boolean } | undefined;
  if (rec && rec.eng >= 30 && replay?.enabled !== false) {
    out.push({ area, label: `Visits recorded, of visits that stayed 3+ seconds (${rec.rec} of ${rec.eng}); must be at least 80%`, period: "last 3 hours", unit: "pct", ours: rec.rec / rec.eng, theirs: 0.8, ok: rec.rec / rec.eng >= 0.8 });
  }
  // Recorded pages that have their first picture (chunk 0, or a big chunk the recorder sent again). Without it the
  // page has no video. Was 1-2% missing until 12-16, then 7-20% when the new theme's smaller pages hit the
  // browser's 64 KB keepalive limit (PR 122).
  const [pg] = await prisma.$queryRaw<{ pages: number; whole: number }[]>`
    SELECT COUNT(*)::int pages, COUNT(*) FILTER (WHERE has0)::int whole FROM (
      SELECT bool_or(seq = 0 OR bytes > 20000) has0 FROM "ReplayChunk"
       WHERE ts >= now() - interval '190 minutes' AND ts < now() - interval '10 minutes' GROUP BY "sessionId", page) p`;
  if (pg && pg.pages >= 50 && replay?.enabled !== false) {
    out.push({ area, label: `Recorded pages with their video complete (${pg.whole} of ${pg.pages}); must be at least 97%`, period: "last 3 hours", unit: "pct", ours: pg.whole / pg.pages, theirs: 0.97, ok: pg.whole / pg.pages >= 0.97 });
  }

  // Yesterday's website orders that have a real visit in our tracking, not just the checkout steps. Compared with the
  // website's own orders, not with Shopify's sessions: those include bot waves (14,691 on 12-20, ~2,400 a day before),
  // and its "sessions that completed checkout" include Shop app orders, which never open the store. On 12-23 that read
  // 45 visits vs 61 while all 48 website orders had their visit.
  const y = addDayKey(todayKey(), -1);
  const [seen] = await prisma.$queryRaw<{ total: number; linked: number }[]>`SELECT COUNT(*)::int total,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "WebSession" s WHERE s."orderId" = o.id AND s.id NOT LIKE 'ck%' AND ${HUMAN}))::int linked
    FROM "Order" o WHERE o."channelKey" = 'online_store' AND NOT o.test
     AND ((o."processedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})::date = ${y}::date`;
  if (seen && seen.total >= 10) {
    const r = seen.linked / seen.total;
    out.push({ area, label: `Website orders with a visit to the store in our tracking (${seen.linked} of ${seen.total}); must be at least 90%`, period: y, unit: "pct", ours: r, theirs: 0.9, ok: r >= 0.9 });
  }
  const [m] = await prisma.$queryRaw<{ total: number; matched: number }[]>`SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE "visitorId" IS NOT NULL)::int matched FROM "Order"
    WHERE "channelKey" = 'online_store' AND NOT test AND (("processedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ})::date = ${y}::date`;
  // Every website order our tracking tied to a visitor must show as a visit that bought (Website overview, funnel, Visitors).
  const [b] = await prisma.$queryRaw<{ total: number; marked: number }[]>`SELECT COUNT(*)::int total,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "WebSession" w WHERE w."orderId" = o.id AND w."maxStep" >= 10))::int marked
    FROM "Order" o WHERE o."channelKey" = 'online_store' AND NOT o.test AND o."totalSales" > 0 AND o."visitorId" IS NOT NULL
     AND o."processedAt" >= now() - interval '7 days' AND o."processedAt" < now() - interval '15 minutes'`;
  if (b?.total) out.push({ area, label: `Website orders with a tracked visitor that show as a visit that bought (${b.marked} of ${b.total}); must be at least 97%`, period: "last 7 days", unit: "pct", ours: b.marked / b.total, theirs: 0.97, ok: b.marked / b.total >= 0.97 });
  // A visit whose source never reached attribution makes its order look direct (4 in 10 between 12-20 and 12-23).
  const gap = await touchpointGap(new Date(Date.now() - 86_400_000));
  if (gap.visits >= 30) out.push({ area, label: `Visits whose source reached Attribution (${gap.visits - gap.missing} of ${gap.visits}); must be at least 99%`, period: "last 24 hours", unit: "pct", ours: 1 - gap.missing / gap.visits, theirs: 0.99, ok: gap.missing / gap.visits <= 0.01 });
  // Shopify's abandoned checkouts tied to the store visit they came from (cart carries our visit id, or the checkout
  // steps carry its token). Drops when the theme loses our tracking line or checkout steps stop reaching us.
  const [ck] = await prisma.$queryRaw<{ total: number; linked: number }[]>`SELECT COUNT(*)::int total,
      COUNT(*) FILTER (WHERE "sessionId" IS NOT NULL AND "sessionId" NOT LIKE 'ck%')::int linked
    FROM "ShopifyCheckout" WHERE "createdAt" >= now() - interval '4 hours' AND "createdAt" < now() - interval '30 minutes'`;
  if (ck && ck.total >= 5) out.push({ area, label: `Shopify checkouts tied to the store visit they came from (${ck.linked} of ${ck.total}); must be at least 80%`, period: "last 4 hours", unit: "pct", ours: ck.linked / ck.total, theirs: 0.8, ok: ck.linked / ck.total >= 0.8 });
  // What shoppers enter at checkout. Shopify decides what it passes on and changes that without notice (on 12-23 the
  // discount code box went blank), so a field that stops arriving must show up here first.
  // Refused codes are judged from the day the checkout pixel started sending them. A used-up code has its
  // own check: Shopify sends that refusal without the code (USED_UP in site/checkout-screen.ts), and the pixel reads it
  // from the cart, which it can't for "Buy it now" checkouts that skip the cart.
  const CODES_FROM = "2026-12-30 05:00:00", capture = out.length;
  const [typed] = await prisma.$queryRaw<{ total: number; full: number; refused: number; named: number }[]>`SELECT
      COUNT(*) FILTER (WHERE type = 'ck_field')::int total,
      COUNT(*) FILTER (WHERE type = 'ck_field' AND (props->>'value' IS NOT NULL OR props->>'hidden' IS NOT NULL))::int "full",
      COUNT(*) FILTER (WHERE type = 'js_error' AND ts >= ${CODES_FROM}::timestamp)::int refused,
      COUNT(*) FILTER (WHERE type = 'js_error' AND ts >= ${CODES_FROM}::timestamp AND (props->>'code' IS NOT NULL OR props->>'hidden' IS NOT NULL OR props->>'msg' LIKE '% discount code %' AND props->>'msg' NOT LIKE 'Enter %'))::int named
    FROM "Event" WHERE ts >= now() - interval '48 hours' AND (
      (type = 'ck_field' AND props->>'act' = 'change' AND props->>'id' IN ('contact_email', 'delivery_first_name', 'delivery_last_name', 'delivery_address1', 'delivery_city', 'delivery_postal_code', 'delivery_phone'))
      OR (type = 'js_error' AND props->>'src' = 'checkout_alert' AND props->>'target' = 'cart.discountCode' AND props->>'msg' NOT ILIKE '%reached its usage limit%'))`;
  if (typed && typed.total >= 20) out.push({ area, label: `Contact and address fields typed at checkout that arrived with their text (${typed.full} of ${typed.total}); must be at least 90%`, period: "last 48 hours", unit: "pct", ours: typed.full / typed.total, theirs: 0.9, ok: typed.full / typed.total >= 0.9 });
  if (typed && typed.refused >= 4) out.push({ area, label: `Discount codes refused at checkout where we know the code (${typed.named} of ${typed.refused}); must be at least 90%`, period: "last 48 hours", unit: "pct", ours: typed.named / typed.refused, theirs: 0.9, ok: typed.named / typed.refused >= 0.9 });
  const [spent] = await prisma.$queryRaw<{ total: number; named: number }[]>`SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE props->>'code' IS NOT NULL OR props->>'hidden' IS NOT NULL)::int named
    FROM "Event" WHERE type = 'js_error' AND ts >= now() - interval '7 days' AND ts >= '2026-12-30 18:00:00'::timestamp
      AND props->>'src' = 'checkout_alert' AND props->>'target' = 'cart.discountCode' AND props->>'msg' ILIKE '%reached its usage limit%'`;
  if (spent && spent.total >= 4) out.push({ area, label: `Used-up discount codes entered at checkout where we know the code (${spent.named} of ${spent.total}); must be at least 50%`, period: "last 7 days", unit: "pct", ours: spent.named / spent.total, theirs: 0.5, ok: spent.named / spent.total >= 0.5 });
  // Any checkout field at all, also ones not named above: it came with its text over the past month and now mostly doesn't.
  const gone = await prisma.$queryRaw<{ id: string; n: number; v: number }[]>`SELECT id, n::int, v::int FROM (
      SELECT props->>'id' AS id,
        COUNT(*) FILTER (WHERE ts >= now() - interval '48 hours') AS n,
        COUNT(*) FILTER (WHERE ts >= now() - interval '48 hours' AND (props->>'value' IS NOT NULL OR props->>'hidden' IS NOT NULL)) AS v,
        COUNT(*) FILTER (WHERE ts < now() - interval '48 hours') AS n0,
        COUNT(*) FILTER (WHERE ts < now() - interval '48 hours' AND (props->>'value' IS NOT NULL OR props->>'hidden' IS NOT NULL)) AS v0
      FROM "Event" WHERE type = 'ck_field' AND ts >= now() - interval '30 days' AND props->>'act' = 'change' AND props->>'id' NOT ILIKE '%reductions%' GROUP BY 1
    ) f WHERE n >= 8 AND n0 >= 10 AND v0 >= n0 * 0.5 AND v < n * 0.5`;
  if (typed && typed.total >= 20) out.push({ area, label: gone.length ? `Checkout fields that stopped arriving with their text: ${gone.map((g) => `${g.id} (${g.v} of ${g.n})`).join(", ")}; must be 0` : "Checkout fields that stopped arriving with their text; must be 0", period: "last 48 hours", unit: "int", ours: gone.length, theirs: 0, ok: gone.length === 0 });
  // Said at the top of every page (live/freshness.ts), not only on Data quality: nobody opens that to look for this.
  const lost = out.slice(capture).filter((c) => !c.ok).map((c) => c.label);
  await prisma.setting.upsert({ where: { key: "checkout_capture" }, create: { key: "checkout_capture", value: { lost } }, update: { value: { lost } } });
  if (m?.total) out.push({ area, label: `Website orders matched to a tracked visit (${m.matched} of ${m.total}); must be at least 90%`, period: y, unit: "pct", ours: m.matched / m.total, theirs: 0.9, ok: m.matched / m.total >= 0.9 });
  return { checks: out, note: notes.join(". ") };
}

// ---------- background updates ----------

/** The scheduled jobs (render.yaml) and how many minutes may pass between two runs before one counts as missed. */
export const CRON_JOBS: Record<string, number> = {
  "shopify-orders": 45, "shopify-products": 150, "costs-hub": 150, veeqo: 150, "fbm-invoices": 150, ads: 150, "costs-apply": 150, attribution: 150,
  klaviyo: 7 * 60, "shopify-sessions": 30 * 60, insights: 30 * 60,
};

type LiveTasks = { at: string; tasks: Record<string, { everyMin: number; lastStart: string; lastOk: string | null; lastError: string | null; failsInRow: number; stuck?: string }> };

/**
 * Background updates that stop or keep failing are invisible on the pages (the numbers just stop moving), so every
 * hour: the live sync inside the web service is running, none of its tasks failed 3 times in a row, got stuck or went
 * without a good run for 3 of its turns, and every scheduled job ran on time and finished. A platform that is not
 * connected doesn't count.
 */
export async function checkBackground(now = Date.now()): Promise<{ checks: Check[]; note: string }> {
  const area = "Background updates", out: Check[] = [], notes: string[] = [];
  const mins = (iso: string | null | undefined) => (iso ? Math.round((now - Date.parse(iso)) / 60_000) : Infinity);
  const lt = (await prisma.setting.findUnique({ where: { key: "live_tasks" } }))?.value as LiveTasks | undefined;
  if (lt) {
    out.push(check(area, `Live updates inside the web service last reported ${mins(lt.at)} min ago; must be within 30`, "", "int", mins(lt.at) <= 30 ? 0 : 1, 0));
    for (const [name, t] of Object.entries(lt.tasks ?? {})) {
      if (t.lastError && /not connected/i.test(t.lastError)) continue;
      const late = mins(t.lastOk) > Math.max(30, 3 * t.everyMin) && mins(t.lastStart) < Infinity;
      const bad = t.failsInRow >= 3 || !!t.stuck || late;
      if (bad) notes.push(`${name}: ${t.stuck ? "got stuck" : t.failsInRow >= 3 ? `failed ${t.failsInRow} times in a row` : `no good run for ${mins(t.lastOk)} min`}${t.lastError ? ` (${t.lastError.slice(0, 120)})` : ""}`);
      out.push(check(area, `Live task "${name}" (every ${t.everyMin} min) is running and succeeding`, "", "int", bad ? 1 : 0, 0));
    }
  }
  const rows = await prisma.syncStatus.findMany({ where: { source: { in: Object.keys(CRON_JOBS) } } });
  for (const r of rows) {
    if (!r.ok && /not connected/i.test(r.message ?? "")) continue;
    const late = mins(r.ranAt?.toISOString()) > CRON_JOBS[r.source];
    if (!r.ok || late) notes.push(`${r.source}: ${!r.ok ? `last run failed (${(r.message ?? "").slice(0, 120)})` : `last ran ${mins(r.ranAt?.toISOString())} min ago`}`);
    out.push(check(area, `Scheduled job "${r.source}" ran on time and finished`, "", "int", !r.ok || late ? 1 : 0, 0));
  }
  // Platform reads that report their own result (a failure there is caught so the other platforms still run).
  const plats = await prisma.syncStatus.findMany({ where: { source: { in: ["meta", "google", "tiktok", "inventory-hub", "impact"] }, ranAt: { gte: new Date(now - 86_400_000) } } });
  for (const r of plats) {
    if (!r.ok && /not connected/i.test(r.message ?? "")) continue;
    if (!r.ok) notes.push(`${r.source}: last read failed (${(r.message ?? "").slice(0, 120)})`);
    out.push(check(area, `Reading ${r.source} succeeded`, "", "int", r.ok ? 0 : 1, 0));
  }
  // Shipped orders without a shipping cost: the source can answer and still have stopped (Inventory Hub's move, 2026-12-23).
  const gap = await labelGap();
  if (labelsStopped(gap)) notes.push(`shipping costs stopped: ${gap.missing} of ${gap.shipped} shipped orders placed 1 to 4 days ago have none`);
  out.push(check(area, "Shipped orders of the last 4 days are getting their shipping cost", "", "int", labelsStopped(gap) ? gap.missing : 0, 0));
  // Orders the sync could not save are set aside and read again every run; one still failing after 3 tries is named here.
  const aside = ((await prisma.setting.findUnique({ where: { key: "orders_set_aside" } }))?.value ?? {}) as Record<string, { error: string; tries: number }>;
  const stuck = Object.entries(aside).filter(([, x]) => x.tries >= 3);
  if (stuck.length) notes.push(`orders that can't be saved: ${stuck.slice(0, 5).map(([id, x]) => `${id} (${x.error.slice(0, 80)})`).join(", ")}`);
  out.push(check(area, "Orders from Shopify that could not be saved after 3 tries", "", "int", stuck.length, 0));
  return { checks: out, note: notes.length ? notes.join("; ") : "Every live task and scheduled job is running." };
}

// ---------- connections ----------

export async function checkConnections(): Promise<Connection[]> {
  const out: Connection[] = [];
  const t = async (name: string, f: () => Promise<{ ok: boolean; detail: string }>) => {
    try { out.push({ name, ...(await f()) }); } catch (e) { out.push({ name, ok: false, detail: (e as Error).message.slice(0, 200) }); }
  };
  await t("Shopify", async () => {
    const c = await shopifyCreds();
    // Our app signs in with its client id + secret (no stored token), the same way the order sync does.
    if (!c.accessToken && !(c.clientId && c.clientSecret)) return { ok: false, detail: "not connected" };
    const d = await shopifyGql<{ shop: { name: string }; currentAppInstallation: { accessScopes: { handle: string }[] } }>("{ shop { name } currentAppInstallation { accessScopes { handle } } }");
    const scopes = d.currentAppInstallation.accessScopes.map((s) => s.handle);
    const need = ["read_orders", "read_all_orders", "read_products", "read_reports"].filter((s) => !scopes.includes(s));
    const hooks = (await prisma.setting.findUnique({ where: { key: "shopify_webhooks" } }))?.value as { missing?: string[] } | undefined;
    const missing = hooks?.missing ?? [];
    return { ok: !need.length && !missing.length, detail: `${d.shop.name}; ${need.length ? `missing access: ${need.join(", ")}` : "full order history and reports access"}; ${missing.length ? `webhooks missing: ${missing.join(", ")}` : "live order webhooks on"}` };
  });
  await t("Meta", async () => {
    const s = await metaAccountsStatus();
    if (!s) return { ok: false, detail: "not connected" };
    if (!s.length) return { ok: false, detail: "connected, but no ad account is ticked" };
    return { ok: s.every((a) => a.ok), detail: s.map((a) => `${a.name} (${a.id}): ${a.status}`).join("; ") };
  });
  await t("Klaviyo", async () => { await klaviyoAuth(); return { ok: true, detail: `signed in to ${await klaviyoAccountName()}` }; });
  await t("Inventory Hub", async () => {
    const c = await hubCreds();
    if (!c.url) return { ok: false, detail: "not connected" };
    const p = await productCogs(todayKey());
    return { ok: true, detail: `${p.products.length.toLocaleString("en-US")} products and ${p.listings.length.toLocaleString("en-US")} listings with costs` };
  });
  // Label prices come from Veeqo through Inventory Hub; Veeqo is only read directly when someone added its key here.
  if (await veeqoKey()) await t("Veeqo", async () => {
    const l = await prisma.shippingLabel.aggregate({ _max: { syncedAt: true }, _count: { _all: true } });
    return { ok: true, detail: `${l._count._all.toLocaleString("en-US")} labels stored, last read ${l._max.syncedAt?.toISOString().slice(0, 16).replace("T", " ") ?? "never"} UTC` };
  });
  await t("Google Ads", async () => { const g = await googleCreds(); return { ok: !!g.refreshToken && g.customerIds.length > 0, detail: g.refreshToken ? `${g.customerIds.length} account(s) selected` : "not connected" }; });
  await t("TikTok", async () => { const k = await tiktokCreds(); return { ok: !!k.token, detail: k.token ? `${k.advertiserIds.length} advertiser account(s) selected` : "not connected" }; });
  return out;
}

// ---------- run ----------

type Step = [string, () => Promise<Check[] | null | { checks: Check[]; note: string }>];
type StepResult = { name: string; checks: Check[]; note: string | null; error: string | null };

async function runStep([name, fn]: Step): Promise<StepResult> {
  try {
    // A check that hits Shopify's rate limit (the order re-read shares the bucket) gets one more try a minute later.
    const r = await fn().catch(async (e: Error) => {
      if (!/too many retries|throttl/i.test(e.message)) throw e;
      await new Promise((s) => setTimeout(s, 60_000));
      return fn();
    });
    if (r === null) {
      // Not due this hour: carry the last result over.
      const prev = (await prisma.setting.findUnique({ where: { key: "data_checks_klaviyo" } }))?.value as Check[] | undefined;
      return { name, checks: prev ?? [], note: null, error: null };
    }
    if (Array.isArray(r)) {
      if (name === "Klaviyo") await prisma.setting.upsert({ where: { key: "data_checks_klaviyo" }, create: { key: "data_checks_klaviyo", value: r as object }, update: { value: r as object } });
      return { name, checks: r, note: null, error: null };
    }
    return { name, checks: r.checks, note: r.note, error: null };
  } catch (e) { return { name, checks: [], note: null, error: String((e as Error).message).slice(0, 300) }; }
}

const SHOPIFY_TOTALS = /^(Shopify: Summary cards by month|Shopify: sales channels|Products page|Customers page)/;
const monthStart = (p: string) => (/^\d{4}-\d{2}/.test(p) ? `${p.slice(0, 7)}-01` : null);

/**
 * Correct what a failed check points at, from the source: orders whose figures differ from Shopify's report are read
 * again (or removed, if Shopify no longer has them), positions recounted, uncredited orders credited, Meta days
 * pulled again, costs worked out again. Returns what was done, in plain words.
 */
export async function repairFrom(failed: Check[]): Promise<string[]> {
  const done: string[] = [], y = addDayKey(todayKey(), -1);
  const at = (area: RegExp | string) => failed.filter((c) => (typeof area === "string" ? c.area.startsWith(area) : area.test(c.area)));
  const tryIt = async (what: string, f: () => Promise<string | null>) => {
    try { const r = await f(); if (r) done.push(r); } catch (e) { done.push(`${what}: could not finish (${(e as Error).message.slice(0, 120)})`); }
  };
  // Sales totals: find the orders that differ, month by month (newest first, at most 3 months an hour).
  const months = [...new Set(at(SHOPIFY_TOTALS).map((c) => monthStart(c.period)).filter((m): m is string => !!m))].sort().reverse().slice(0, 3);
  for (const m of months) {
    await tryIt(`Orders of ${m.slice(0, 7)}`, async () => {
      const end = monthEnd(m.slice(0, 7)) < y ? monthEnd(m.slice(0, 7)) : y;
      const ids = await ordersDifferingFromShopify(m, end);
      if (!ids.length) return null;
      const r = await reReadOrders(ids);
      return `${m.slice(0, 7)}: ${ids.length} order${ids.length === 1 ? "" : "s"} differed from Shopify's report; read again ${r.reread}${r.removed ? `, removed ${r.removed} Shopify no longer has` : ""}`;
    });
  }
  // Single orders named by the order checks.
  const names = [...new Set([...at("Shopify: "), ...at("Shopify: details")].map((c) => c.label.split(":")[0]).filter((x) => x.startsWith("#") || /^[A-Z0-9]{6,}$/.test(x)))];
  if (names.length) await tryIt("Orders", async () => {
    const ids = (await prisma.order.findMany({ where: { name: { in: names } }, select: { id: true } })).map((o) => o.id);
    const r = await reReadOrders(ids);
    return `${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}: read again from Shopify (${r.reread})${r.removed ? `, removed ${r.removed} Shopify no longer has` : ""}`;
  });
  if (at("Shopify: details").some((c) => c.label.startsWith("Website orders whose"))) await tryIt("Order positions", async () => {
    const n = await fixOrderPositions();
    return n ? `"Nth order for this customer" recounted on ${n} order${n === 1 ? "" : "s"}` : null;
  });
  if (at("Shopify: details").some((c) => c.label.startsWith("Website orders older than"))) await tryIt("Visit records", async () => {
    const n = await fillOrderVisits({ days: 3, budgetMs: 2 * 60_000, countsBudgetMs: 0, onFilled: (ids) => attributeOrders(ids) });
    return n ? `Shopify's visit record filled in on ${n} website order${n === 1 ? "" : "s"}` : null;
  });
  if (at("Website tracking").some((c) => c.label.includes("visit that bought"))) await tryIt("Visits that bought", async () => {
    const r = await linkOrderVisits(30);
    const n = r.fromEvents + r.fromVisitor;
    return n ? `${n} visit${n === 1 ? "" : "s"} that placed a website order marked as bought` : null;
  });
  if (at("Our pages agree").some((c) => (c.label.startsWith("Attribution") || c.label.startsWith("Who gets credit")))) await tryIt("Credit", async () => {
    const n = await creditMissingOrders();
    return n ? `${n} order${n === 1 ? "" : "s"} that had no channel credit were credited` : null;
  });
  // Meta: pull the differing months (account checks) or the last 30 days (ad checks) again.
  const metaMonths = [...new Set(at("Meta account").map((c) => monthStart(c.period)).filter((m): m is string => !!m))];
  for (const m of metaMonths.slice(0, 2)) await tryIt("Meta", async () => {
    const end = monthEnd(m.slice(0, 7)) < y ? monthEnd(m.slice(0, 7)) : y;
    await rePullMeta(m, end);
    return `Meta ${m.slice(0, 7)}: pulled again from Meta`;
  });
  if (at("Meta: ").length) await tryIt("Meta ads", async () => { await rePullMeta(addDayKey(y, -29), y); return "Meta ads, last 30 days: pulled again from Meta"; });
  if (at("Google Ads: ").length) await tryIt("Google ads", async () => { await rePullGoogle(addDayKey(y, -29), y); return "Google ads, last 30 days: pulled again from Google"; });
  if (at("Background updates").some((c) => c.label === "Reading meta succeeded") && !at("Meta").length) await tryIt("Meta", async () => { await rePullMeta(addDayKey(y, -6), y); return "Meta, last 7 days: read again after a failed read"; });
  if (at("Background updates").some((c) => c.label.startsWith("Orders from Shopify that could not be saved"))) await tryIt("Set-aside orders", async () => {
    const aside = ((await prisma.setting.findUnique({ where: { key: "orders_set_aside" } }))?.value ?? {}) as Record<string, unknown>;
    const r = await reReadOrders(Object.keys(aside));
    return `${Object.keys(aside).length} order(s) the sync had set aside: read again from Shopify (${r.reread})`;
  });
  const spend = at(SPEND_AREA);
  if (spend.length) await tryIt("Shop Campaigns and Shopify Email cost", async () => {
    const from = spend.map((c) => `${c.period}-01`).sort()[0], labels = [...new Set(spend.map((c) => c.label))];
    await rereadShopifySpend(labels, from, todayKey());
    return `${labels.join(" and ")} cost since ${from}: read again from Shopify`;
  });
  const emails = at(EMAIL_AREA);
  if (emails.length) await tryIt("Shopify Email sends, opens and clicks", async () => {
    const from = emails.map((c) => `${c.period}-01`).sort()[0];
    await rereadShopifyEmail(from, todayKey());
    return `Shopify Email since ${from}: read again from Shopify`;
  });
  if (at("Inventory Hub").length) await tryIt("Costs", async () => { await reCostOrders(addDayKey(y, -7)); return "Order costs of the last 8 days worked out again from Inventory Hub's costs"; });
  return done;
}

export async function runChecks(): Promise<CheckRun> {
  const steps: Step[] = [
    ["Shopify months", checkShopifyMonths], ["Shopify channels", checkShopifyChannels], ["Shopify ad and email cost", checkShopifySpend], ["Shopify Email", checkShopifyEmail], ["Shopify orders", () => checkOrderSample(25)],
    ["Products", checkProducts], ["Customers", checkCustomers], ["Meta accounts", checkMeta], ["Meta ads", checkMetaAds], ["Google ads", checkGoogleAds],
    ["Klaviyo", checkKlaviyo], ["Inventory Hub", checkHubCosts], ["Veeqo", checkVeeqo],
    ["Sales channels filter", checkFiltersApplied], ["Pages agree", checkPagesAgree], ["Order details", checkOrderDetails], ["Website tracking", checkTracking],
    ["Background updates", () => checkBackground()],
  ];
  const results = new Map<string, StepResult>();
  for (const st of steps) results.set(st[0], await runStep(st));
  // Anything that doesn't match gets corrected from its source, then that check runs again.
  const failed = [...results.values()].flatMap((r) => r.checks.filter((c) => !c.ok));
  const repairs = failed.length ? await repairFrom(failed) : [];
  if (repairs.length) {
    const again = new Set([...results.values()].filter((r) => r.name !== "Klaviyo" && r.checks.some((c) => !c.ok)).map((r) => r.name));
    for (const st of steps) if (again.has(st[0])) results.set(st[0], await runStep(st));
    const log = ((await prisma.setting.findUnique({ where: { key: "data_repairs" } }))?.value ?? []) as { at: string; done: string[] }[];
    const value = [{ at: new Date().toISOString(), done: repairs }, ...log].slice(0, 200);
    await prisma.setting.upsert({ where: { key: "data_repairs" }, create: { key: "data_repairs", value }, update: { value } });
  }
  const checks: Check[] = [], errors: Record<string, string> = {}, areas: Record<string, string> = {};
  for (const r of results.values()) {
    checks.push(...r.checks);
    if (r.error) errors[r.name] = r.error;
    if (r.note != null && r.checks[0]) areas[r.checks[0].area] = r.note;
  }
  const connections = await checkConnections().catch(() => []);
  const mv = await prisma.setting.findUnique({ where: { key: "orders_map_version" } });
  const note = mv?.value !== ORDER_MAP_VERSION ? "Orders are being re-read from Shopify; sales, product and customer figures settle when that finishes (the order sample only uses orders already re-read)." : null;
  const run: CheckRun = { ranAt: new Date().toISOString(), note, checks, errors, connections, areas, repairs };
  await prisma.setting.upsert({ where: { key: "data_checks" }, create: { key: "data_checks", value: run as object }, update: { value: run as object } });
  return run;
}
