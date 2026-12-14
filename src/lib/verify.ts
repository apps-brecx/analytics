// Data checks: the dashboard's stored numbers against each source, asked for separately
// from the syncs. Totals by month (Shopify's sales report, Meta's account totals), the
// page functions themselves (the Summary cards, Products, Customers), and random samples
// compared field by field (orders against Shopify, ads against Meta, label costs against
// Veeqo, order costs against Inventory Hub). Plus whether each connection works.
// Results are stored in Setting "data_checks" and shown on Data health.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { hubCreds, metaCreds, shopifyCreds, veeqoKey, klaviyoAuth, googleCreds, tiktokCreds } from "./connect/creds";
import { lineUnitCost } from "./costs";
import { customerSummary } from "./customers";
import { orderCogs, productCogs } from "./integrations/inventoryHub";
import { klaviyoAccountName, klaviyoCampaignTotals } from "./integrations/klaviyo";
import { metaAccountMonthly, metaAccountsStatus, metaAdTotals } from "./integrations/meta";
import { ORDER_MAP_VERSION, shopifyGql } from "./integrations/shopify";
import { DIRECT, veeqoOrderLabels } from "./integrations/veeqo";
import { storeAgg } from "./metrics";
import { productTable } from "./products";
import { addDayKey, STORE_TZ, todayKey } from "./tz";

export type Check = { area: string; label: string; period: string; unit: "money" | "int"; ours: number; theirs: number; ok: boolean };
export type Connection = { name: string; ok: boolean; detail: string };
export type CheckRun = { ranAt: string; note: string | null; checks: Check[]; errors: Record<string, string>; connections?: Connection[]; areas?: Record<string, string> };

const r2 = (x: number) => Math.round(x * 100) / 100;
/** Money matches within a cent per thousand dollars (rounding); counts must be equal. */
export function matches(unit: Check["unit"], ours: number, theirs: number, slack = 0.00001): boolean {
  if (unit === "int") return Math.round(ours) === Math.round(theirs);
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
    for (const t of theirs) {
      const k = String(t.sales_channel).trim(), o = byShop.get(k);
      const label = o && (o.ours.length > 1 || o.ours[0] !== k) ? `${k} (ours: ${o.ours.join(" + ")})` : k;
      out.push(check("Shopify: sales channels", `${label}: orders`, m, "int", o?.orders ?? 0, Number(t.orders ?? 0)));
      out.push(check("Shopify: sales channels", `${label}: net sales`, m, "money", o?.net ?? 0, Number(t.net_sales ?? 0)));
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
      notes.push(`ad ${a.adId}: ${diffs.length ? diffs.slice(0, 5).join("; ") : "no single day differs (Meta's range total differs from its own days)"}`);
    }
  }
  return { checks: out, note: `${ads.length} ads picked at random that spent in the last 30 days.${notes.length ? ` Days that differ: ${notes.join(" | ")}` : ""}` };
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

/** The last 7 days of orders: Inventory Hub's own cost for each order against the cost we put on it; and every SKU's cost today. */
export async function checkHubCosts(): Promise<{ checks: Check[]; note: string }> {
  const { url, apiKey } = await hubCreds();
  if (!url || !apiKey) return { checks: [], note: "" };
  const to = addDayKey(todayKey(), -1), from = addDayKey(to, -6);
  const hub = await orderCogs(from, to, "Shopify");
  const ours = await prisma.order.findMany({
    where: { processedAt: { gte: new Date(new Date(from).getTime() - 2 * 86_400_000), lt: new Date(new Date(to).getTime() + 3 * 86_400_000) }, cancelledAt: null, test: false },
    select: { id: true, name: true, cogs: true, uncostedLines: true, shippingCost: true, shippingSource: true, hubShippingCost: true, lines: { select: { sku: true, price: true } } },
  });
  const byKey = new Map<string, (typeof ours)[number]>();
  for (const o of ours) { byKey.set(o.id, o); byKey.set(o.name, o); byKey.set(o.name.replace(/^#/, ""), o); }
  let n = 0, mine = 0, theirs = 0, same = 0, shipMine = 0, shipTheirs = 0, caseOrders = 0;
  const offOrders: string[] = [];
  for (const h of hub) {
    const o = byKey.get(h.orderId) ?? byKey.get(h.orderId.replace(/^#/, ""));
    if (!o || o.cogs == null) continue;
    // The hub's label figure as we stored it (kept beside Veeqo's own price once Veeqo is read directly).
    const label = o.hubShippingCost ?? (o.shippingSource === DIRECT || o.shippingSource === "rule" ? null : o.shippingCost);
    if (h.shipping != null && label != null) { shipMine += Number(label); shipTheirs += h.shipping; }
    if (h.uncostedLines > 0 || o.uncostedLines > 0) continue; // compare orders both sides could cost in full
    // Inventory Hub prices a "-Case-N" SKU per case, while wholesale sells it by the bottle: apply the same
    // per-bottle rule to the hub's own unit costs, so what is compared is the hub's cost data, not that rule.
    const price = new Map(o.lines.map((l) => [(l.sku ?? "").toLowerCase(), Number(l.price)]));
    const hubCog = h.lines.length ? h.lines.reduce((a, l) => a + (l.unitCog == null ? 0 : lineUnitCost(l.sku, price.get(l.sku.toLowerCase()) ?? 0, l.unitCog) * l.qty), 0) : h.cog;
    if (h.lines.some((l) => /-case-\d+$/i.test(l.sku) && l.unitCog != null && lineUnitCost(l.sku, price.get(l.sku.toLowerCase()) ?? 0, l.unitCog) !== l.unitCog)) caseOrders++;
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
  return { note: offOrders.length ? `Orders that differ: ${offOrders.join(" | ")}` : "Last 7 days of Shopify orders, compared order by order.", checks: [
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
    if (!c.url || !c.apiKey) return { ok: false, detail: "not connected" };
    const p = await productCogs(todayKey());
    return { ok: true, detail: `${p.products.length.toLocaleString("en-US")} products and ${p.listings.length.toLocaleString("en-US")} listings with costs` };
  });
  await t("Veeqo", async () => {
    if (!(await veeqoKey())) return { ok: false, detail: "not connected" };
    const l = await prisma.shippingLabel.aggregate({ _max: { syncedAt: true }, _count: { _all: true } });
    return { ok: true, detail: `${l._count._all.toLocaleString("en-US")} labels stored, last read ${l._max.syncedAt?.toISOString().slice(0, 16).replace("T", " ") ?? "never"} UTC` };
  });
  await t("Google Ads", async () => { const g = await googleCreds(); return { ok: !!g.refreshToken && g.customerIds.length > 0, detail: g.refreshToken ? `${g.customerIds.length} account(s) selected` : "not connected" }; });
  await t("TikTok", async () => { const k = await tiktokCreds(); return { ok: !!k.token, detail: k.token ? `${k.advertiserIds.length} advertiser account(s) selected` : "not connected" }; });
  return out;
}

// ---------- run ----------

export async function runChecks(): Promise<CheckRun> {
  const checks: Check[] = [], errors: Record<string, string> = {}, areas: Record<string, string> = {};
  const steps: [string, () => Promise<Check[] | null | { checks: Check[]; note: string }>][] = [
    ["Shopify months", checkShopifyMonths], ["Shopify channels", checkShopifyChannels], ["Shopify orders", () => checkOrderSample(25)],
    ["Products", checkProducts], ["Customers", checkCustomers], ["Meta accounts", checkMeta], ["Meta ads", checkMetaAds],
    ["Klaviyo", checkKlaviyo], ["Inventory Hub", checkHubCosts], ["Veeqo", checkVeeqo],
  ];
  for (const [name, fn] of steps) {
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
        if (prev) checks.push(...prev);
      } else if (Array.isArray(r)) {
        checks.push(...r);
        if (name === "Klaviyo") await prisma.setting.upsert({ where: { key: "data_checks_klaviyo" }, create: { key: "data_checks_klaviyo", value: r as object }, update: { value: r as object } });
      } else { checks.push(...r.checks); if (r.checks[0]) areas[r.checks[0].area] = r.note; }
    } catch (e) { errors[name] = String((e as Error).message).slice(0, 300); }
  }
  const connections = await checkConnections().catch(() => []);
  const mv = await prisma.setting.findUnique({ where: { key: "orders_map_version" } });
  const note = mv?.value !== ORDER_MAP_VERSION ? "Orders are being re-read from Shopify; sales, product and customer figures settle when that finishes (the order sample only uses orders already re-read)." : null;
  const run: CheckRun = { ranAt: new Date().toISOString(), note, checks, errors, connections, areas };
  await prisma.setting.upsert({ where: { key: "data_checks" }, create: { key: "data_checks", value: run as object }, update: { value: run as object } });
  return run;
}
