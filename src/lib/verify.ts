// Data checks: the dashboard's stored numbers against each source's own totals,
// asked for separately from the syncs (Shopify's sales report, Meta's account
// totals, Inventory Hub's own order costs). Results are shown on Data health.
import { prisma } from "./db";
import { hubCreds, metaCreds } from "./connect/creds";
import { orderCogs } from "./integrations/inventoryHub";
import { metaAccountMonthly } from "./integrations/meta";
import { ORDER_MAP_VERSION, shopifyGql } from "./integrations/shopify";
import { DIRECT } from "./integrations/veeqo";
import { addDayKey, STORE_TZ, startOfDayUtc, todayKey } from "./tz";

export type Check = { area: string; label: string; period: string; unit: "money" | "int"; ours: number; theirs: number; ok: boolean };
export type CheckRun = { ranAt: string; note: string | null; checks: Check[]; errors: Record<string, string> };

const r2 = (x: number) => Math.round(x * 100) / 100;
/** Money matches within a cent per thousand dollars (rounding); counts must be equal. */
export function matches(unit: Check["unit"], ours: number, theirs: number, slack = 0.00001): boolean {
  if (unit === "int") return Math.round(ours) === Math.round(theirs);
  return Math.abs(ours - theirs) <= Math.max(0.01, Math.abs(theirs) * slack) + 1e-9;
}
const check = (area: string, label: string, period: string, unit: Check["unit"], ours: number, theirs: number, slack?: number): Check =>
  ({ area, label, period, unit, ours: r2(ours), theirs: r2(theirs), ok: matches(unit, ours, theirs, slack) });

const SHOPIFY_METRICS: [string, string, Check["unit"]][] = [
  ["orders", "Orders", "int"], ["gross_sales", "Gross sales", "money"], ["discounts", "Discounts", "money"], ["returns", "Returns", "money"],
  ["net_sales", "Net sales", "money"], ["shipping_charges", "Shipping charged", "money"], ["taxes", "Taxes", "money"], ["total_sales", "Total sales", "money"],
];

/** Every month from 12 months back to yesterday: Shopify's sales report against our sales ledger. */
export async function checkShopify(): Promise<Check[]> {
  const to = addDayKey(todayKey(), -1);
  const from = `${addDayKey(`${to.slice(0, 7)}-01`, -360).slice(0, 7)}-01`;
  const d = await shopifyGql<{ shopifyqlQuery: { parseErrors: string[]; tableData: { rows: Record<string, string>[] } | null } }>(
    `{ shopifyqlQuery(query: "FROM sales SHOW ${SHOPIFY_METRICS.map((m) => m[0]).join(", ")} TIMESERIES month SINCE ${from} UNTIL ${to}") { parseErrors tableData { rows } } }`);
  if (d.shopifyqlQuery.parseErrors?.length) throw new Error(d.shopifyqlQuery.parseErrors.join("; "));
  const ours = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT to_char((e."happenedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM') AS month,
           COUNT(*) FILTER (WHERE e.counted)::int orders, SUM(e.gross) gross_sales, SUM(e.discounts) discounts, SUM(e.returns) returns,
           SUM(e.gross - e.discounts - e.returns) net_sales, SUM(e.shipping) shipping_charges, SUM(e.taxes) taxes,
           SUM(e.gross - e.discounts - e.returns + e.shipping + e.taxes + e.other) total_sales
      FROM "SaleEntry" e JOIN "Order" o ON o.id = e."orderId"
     WHERE NOT o.test AND e."happenedAt" >= ${startOfDayUtc(from)} AND e."happenedAt" < ${startOfDayUtc(addDayKey(to, 1))}
     GROUP BY 1`;
  const mine = new Map(ours.map((r) => [String(r.month), r]));
  const out: Check[] = [];
  for (const row of d.shopifyqlQuery.tableData?.rows ?? []) {
    const month = String(row.month).slice(0, 7), m = mine.get(month) ?? {};
    // Shopify reports discounts and returns as negative amounts; we keep them positive.
    for (const [key, label, unit] of SHOPIFY_METRICS) {
      const theirs = Number(row[key] ?? 0);
      out.push(check("Shopify", label, month, unit, Number(m[key] ?? 0), key === "discounts" || key === "returns" ? -theirs : theirs));
    }
  }
  return out;
}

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
    const area = `Meta ${acct}`;
    out.push(check(area, "Spend", month, "money", Number(o?.spend ?? 0), t?.spend ?? 0));
    out.push(check(area, "Impressions", month, "int", Number(o?.impressions ?? 0), t?.impressions ?? 0));
    out.push(check(area, "Link clicks", month, "int", Number(o?.clicks ?? 0), t?.clicks ?? 0));
    // Meta keeps adding late purchases to past days; the hourly refresh re-reads only the last week, so allow 2%.
    out.push(check(area, "Purchases (Meta's claim)", month, "money", Number(o?.purchases ?? 0), t?.purchases ?? 0, 0.02));
    out.push(check(area, "Purchase value (Meta's claim)", month, "money", Number(o?.value ?? 0), t?.value ?? 0, 0.02));
  }
  return out;
}

/** The last 7 days of orders: Inventory Hub's own cost for each order against the cost we put on it. */
export async function checkHubCosts(): Promise<Check[]> {
  const { url, apiKey } = await hubCreds();
  if (!url || !apiKey) return [];
  const to = addDayKey(todayKey(), -1), from = addDayKey(to, -6);
  const hub = await orderCogs(from, to, "Shopify");
  const ours = await prisma.order.findMany({
    where: { processedAt: { gte: new Date(new Date(from).getTime() - 2 * 86_400_000), lt: new Date(new Date(to).getTime() + 3 * 86_400_000) }, cancelledAt: null, test: false },
    select: { id: true, name: true, cogs: true, uncostedLines: true, shippingCost: true, shippingSource: true, hubShippingCost: true },
  });
  const byKey = new Map<string, (typeof ours)[number]>();
  for (const o of ours) { byKey.set(o.id, o); byKey.set(o.name, o); byKey.set(o.name.replace(/^#/, ""), o); }
  let n = 0, mine = 0, theirs = 0, same = 0, shipMine = 0, shipTheirs = 0;
  for (const h of hub) {
    const o = byKey.get(h.orderId) ?? byKey.get(h.orderId.replace(/^#/, ""));
    if (!o || o.cogs == null) continue;
    // The hub's label figure as we stored it (kept beside Veeqo's own price once Veeqo is read directly).
    const label = o.hubShippingCost ?? (o.shippingSource === DIRECT || o.shippingSource === "rule" ? null : o.shippingCost);
    if (h.shipping != null && label != null) { shipMine += Number(label); shipTheirs += h.shipping; }
    if (h.uncostedLines > 0 || o.uncostedLines > 0) continue; // compare orders both sides could cost in full
    n++; mine += Number(o.cogs); theirs += h.cog;
    if (Math.abs(Number(o.cogs) - h.cog) <= 0.02) same++;
  }
  const period = `${from} to ${to}`;
  return [
    check("Inventory Hub", `COGS of ${n.toLocaleString()} fully costed orders`, period, "money", mine, theirs, 0.005),
    check("Inventory Hub", "Orders whose COGS equals the hub's to the cent", period, "int", same, n),
    check("Inventory Hub", "Inventory Hub's shipping label cost of the matched orders", period, "money", shipMine, shipTheirs),
  ];
}

export async function runChecks(): Promise<CheckRun> {
  const checks: Check[] = [], errors: Record<string, string> = {};
  for (const [name, fn] of [["shopify", checkShopify], ["meta", checkMeta], ["inventory-hub", checkHubCosts]] as const) {
    try { checks.push(...(await fn())); } catch (e) { errors[name] = String((e as Error).message).slice(0, 300); }
  }
  const mv = await prisma.setting.findUnique({ where: { key: "orders_map_version" } });
  const note = mv?.value !== ORDER_MAP_VERSION ? "Orders are being re-read from Shopify; sales figures settle when that finishes." : null;
  const run: CheckRun = { ranAt: new Date().toISOString(), note, checks, errors };
  await prisma.setting.upsert({ where: { key: "data_checks" }, create: { key: "data_checks", value: run as object }, update: { value: run as object } });
  return run;
}
