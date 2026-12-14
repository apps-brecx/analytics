// Inventory Hub (apps-brecx/Inventory-Hub) read-only cost API.
// Auth: x-api-key = the key saved on the Connections page (or INVENTORY_HUB_API_KEY),
// matching the hub's ppc-api-key-analytics setting.
import { prisma } from "../db";
import { addDayKey, todayKey } from "../tz";
import { hubCreds } from "../connect/creds";

async function hub<T>(path: string): Promise<T> {
  const { url, apiKey } = await hubCreds();
  if (!url || !apiKey) throw new Error("Inventory Hub is not connected: add its address and key on the Connections page");
  const r = await fetch(`${url}${path}`, { headers: { "x-api-key": apiKey } });
  if (!r.ok) throw new Error(`Inventory Hub ${path}: ${r.status} ${await r.text().catch(() => "")}`);
  return (await r.json()) as T;
}

// Carrier invoices saved in the FBM app, passed through by the hub (92 days per call).
export type HubInvoiceChannel = { channel: string; labels: number; invoiced: number; recorded: number; recordedLabels: number };
export type HubInvoice = {
  id: string; source: string; invoiceNumber: string; invoiceDate: string | null; periodFrom: string | null; periodTo: string | null;
  month: string | null; total: number; refund: number; unmatched: number; shipments: number | null; matched: number | null;
  partial: boolean; byChannel: HubInvoiceChannel[];
};
export async function hubShippingInvoices(from: string, to: string): Promise<HubInvoice[]> {
  const r = await hub<{ ok: boolean; invoices: HubInvoice[] }>(`/api/ppc/shipping-invoices?from=${from}&to=${to}`);
  return r.invoices ?? [];
}

export type HubListing = { sku: string; unitCost: number; mapped: boolean; parts: { productSku: string; name: string | null; ups: number; unitCost: number; cogs?: Record<string, unknown> | null }[] };
export type HubProductCogs = { ok: boolean; asOf: string; products: { sku: string; name: string | null; unitCost: number; cogs?: Record<string, unknown> | null }[]; listings: HubListing[] };
export type HubOrder = { orderId: string; channel: string; units: number; cog: number; uncostedLines: number; shipping: number | null; shippingSource: string | null; lines: { sku: string; qty: number; unitCog: number | null; cog: number | null }[] };

export async function productCogs(asOf?: string): Promise<HubProductCogs> {
  return hub<HubProductCogs>(`/api/ppc/product-cogs${asOf ? `?asOf=${asOf}` : ""}`);
}

export async function orderCogs(from: string, to: string, channel?: string): Promise<HubOrder[]> {
  const q = new URLSearchParams({ from, to, ...(channel ? { channel } : {}) });
  const j = await hub<{ ok: boolean; orders: HubOrder[] }>(`/api/ppc/order-cogs?${q}`);
  return j.orders ?? [];
}

/**
 * Store today's unit cost per SKU (products and listings). A row is written
 * only when the cost changed since the SKU's latest row, so the table is the
 * cost history and orders are costed as of their own date.
 */
export async function syncUnitCosts(asOf = todayKey()) {
  const j = await productCogs(asOf);
  const rows = new Map<string, { cost: number; parts: unknown }>();
  for (const p of j.products) rows.set(p.sku.toLowerCase(), { cost: p.unitCost, parts: p.cogs ?? null });
  for (const l of j.listings) rows.set(l.sku.toLowerCase(), { cost: l.unitCost, parts: { listing: l.parts } });
  let changed = 0;
  for (const [sku, v] of rows) {
    if (!(v.cost > 0)) continue;
    const last = await prisma.unitCost.findFirst({ where: { sku, source: "inventory-hub", effectiveFrom: { lte: new Date(asOf) } }, orderBy: { effectiveFrom: "desc" } });
    if (last && Math.abs(Number(last.cost) - v.cost) < 0.00005) continue;
    await prisma.unitCost.upsert({
      where: { sku_effectiveFrom_source: { sku, effectiveFrom: new Date(asOf), source: "inventory-hub" } },
      create: { sku, effectiveFrom: new Date(asOf), cost: v.cost, parts: v.parts as object, source: "inventory-hub" },
      update: { cost: v.cost, parts: v.parts as object },
    });
    changed++;
  }
  await prisma.syncStatus.upsert({ where: { source: "inventory-hub" }, create: { source: "inventory-hub", ranAt: new Date(), rows: changed }, update: { ranAt: new Date(), ok: true, rows: changed, message: null } });
  return { skus: rows.size, changed };
}

/** Backfill history: one cost snapshot per month start for the last N months. */
export async function backfillUnitCosts(months = 24) {
  const t = todayKey();
  for (let i = months; i >= 1; i--) {
    const d = new Date(`${t.slice(0, 7)}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i + 1);
    await syncUnitCosts(d.toISOString().slice(0, 10));
  }
  await syncUnitCosts(t);
}

type LabelState = { shippingCost: unknown; shippingSource: string | null; hubShippingCost: unknown };
/**
 * What to write when Inventory Hub reports a label cost for an order. Its figure always goes to
 * hubShippingCost. It becomes the order's shipping cost too, unless Veeqo itself has already given
 * one (source veeqo_api): the first-hand figure wins and the hub's stays beside it as a cross-check.
 * Returns null when nothing would change.
 */
export function hubLabelUpdate(o: LabelState, shipping: number, source: string | null): { hubShippingCost?: number; shippingCost?: number; shippingSource?: string | null } | null {
  const same = (v: unknown) => v != null && Math.abs(Number(v) - shipping) < 0.005;
  const data: { hubShippingCost?: number; shippingCost?: number; shippingSource?: string | null } = {};
  if (!same(o.hubShippingCost)) data.hubShippingCost = shipping;
  if (o.shippingSource !== "veeqo_api" && !(same(o.shippingCost) && o.shippingSource === source)) { data.shippingCost = shipping; data.shippingSource = source; }
  return Object.keys(data).length ? data : null;
}

/**
 * Actual shipping label cost per order (Veeqo, FBM app fallback). Inventory
 * Hub keys Shopify orders by its own order id; we match on our order id,
 * order name, and the name without '#'.
 */
export async function syncShippingCosts(from: string, to: string) {
  let n = 0;
  // One week per call: a quarter of orders with their lines is too big for a 512 MB job.
  for (let a = from; a <= to; a = addDayKey(a, 7)) {
    const b = addDayKey(a, 6) < to ? addDayKey(a, 6) : to;
    const orders = await orderCogs(a, b, "Shopify");
    if (!orders.some((h) => h.shipping != null)) continue;
    // Match in memory against our orders around the week and write only what differs:
    // one lookup per order by name was far too slow for two years of history.
    const ours = await prisma.order.findMany({
      where: { processedAt: { gte: new Date(new Date(a).getTime() - 14 * 86_400_000), lt: new Date(new Date(b).getTime() + 15 * 86_400_000) } },
      select: { id: true, name: true, shippingCost: true, shippingSource: true, hubShippingCost: true },
    });
    const byKey = new Map<string, (typeof ours)[number]>();
    for (const o of ours) { byKey.set(o.id, o); byKey.set(o.name, o); byKey.set(o.name.replace(/^#/, ""), o); }
    for (const h of orders) {
      if (h.shipping == null) continue;
      const o = byKey.get(h.orderId) ?? byKey.get(h.orderId.replace(/^#/, ""));
      if (!o) continue;
      const data = hubLabelUpdate(o, h.shipping, h.shippingSource);
      if (!data) continue;
      await prisma.order.update({ where: { id: o.id }, data });
      if ("shippingCost" in data) n++;
    }
  }
  return n;
}

/**
 * The frequent version of syncUnitCosts: one read of our latest cost per SKU
 * instead of one query per SKU, so it can run every few minutes. Returns the
 * SKUs whose cost changed, and which of them had no cost before (those reach
 * back over every past order, not just today's).
 */
export async function syncUnitCostsFast(asOf = todayKey()) {
  const j = await productCogs(asOf);
  const rows = new Map<string, { cost: number; parts: unknown }>();
  for (const p of j.products) rows.set(p.sku.toLowerCase(), { cost: p.unitCost, parts: p.cogs ?? null });
  for (const l of j.listings) rows.set(l.sku.toLowerCase(), { cost: l.unitCost, parts: { listing: l.parts } });
  const latest = await prisma.$queryRaw<{ sku: string; cost: number }[]>`
    SELECT DISTINCT ON (lower(sku)) lower(sku) AS sku, cost::float8 AS cost FROM "UnitCost"
     WHERE source = 'inventory-hub' AND "effectiveFrom" <= ${new Date(asOf)} ORDER BY lower(sku), "effectiveFrom" DESC`;
  const known = new Map(latest.map((r) => [r.sku, r.cost]));
  const changed: string[] = [], firstCost: string[] = [];
  for (const [sku, v] of rows) {
    if (!(v.cost > 0)) continue;
    const last = known.get(sku);
    // Costs are stored to 4 decimals; compare at that precision so a rounding tail never reads as a change.
    if (last != null && Math.round(last * 1e4) === Math.round(v.cost * 1e4)) continue;
    await prisma.unitCost.upsert({
      where: { sku_effectiveFrom_source: { sku, effectiveFrom: new Date(asOf), source: "inventory-hub" } },
      create: { sku, effectiveFrom: new Date(asOf), cost: v.cost, parts: v.parts as object, source: "inventory-hub" },
      update: { cost: v.cost, parts: v.parts as object },
    });
    changed.push(sku);
    if (last == null) firstCost.push(sku);
  }
  return { skus: rows.size, changed, firstCost };
}

/**
 * Label costs for recent orders, matched in memory and written only where the
 * amount differs. Returns the ids of the orders that changed.
 */
export async function syncShippingCostsRecent(days = 3) {
  const to = todayKey(), from = addDayKey(to, -days);
  const hubOrders = await orderCogs(from, to, "Shopify");
  const ours = await prisma.order.findMany({ where: { processedAt: { gte: new Date(new Date(from).getTime() - 2 * 86_400_000) } }, select: { id: true, name: true, shippingCost: true, shippingSource: true, hubShippingCost: true } });
  const byKey = new Map<string, (typeof ours)[number]>();
  for (const o of ours) { byKey.set(o.id, o); byKey.set(o.name, o); byKey.set(o.name.replace(/^#/, ""), o); }
  const changed: string[] = [];
  for (const h of hubOrders) {
    if (h.shipping == null) continue;
    const o = byKey.get(h.orderId) ?? byKey.get(h.orderId.replace(/^#/, ""));
    if (!o) continue;
    const data = hubLabelUpdate(o, h.shipping, h.shippingSource);
    if (!data) continue;
    await prisma.order.update({ where: { id: o.id }, data });
    if ("shippingCost" in data) changed.push(o.id);
  }
  return changed;
}
