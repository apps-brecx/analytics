// Veeqo (shipping) read straight from Veeqo's own API: the price paid for each
// label, per order. Auth is the account's API key in the x-api-key header.
// Docs: https://developers.veeqo.com (5 requests a second, bucket of 100).
//
// What Veeqo can and cannot tell us:
//  - allocations[].shipment.outbound_label_charges is the price of a label bought
//    at Veeqo's rates. A label bought on the seller's own carrier account has no price here.
//  - Carrier adjustments made after the fact (re-weighs, billed up to 60 days later)
//    are only on Veeqo's billing page, not in the API.
import { prisma } from "../db";
import { veeqoKey } from "../connect/creds";

const BASE = process.env.VEEQO_API_BASE || "https://api.veeqo.com";
const PAGE = 100;
export const SOURCE = "veeqo";
/** Order.shippingSource for a cost read from Veeqo directly. */
export const DIRECT = "veeqo_api";

// ---------- reading Veeqo's order JSON (pure, tested) ----------

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const date = (v: unknown): Date | null => { const s = str(v); if (!s) return null; const d = new Date(s); return isNaN(d.getTime()) ? null : d; };
/** A money amount: a number, a numeric string, or null. Never NaN. */
export function amount(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/**
 * The price paid for one label. outbound_label_charges.value is the normal place; Veeqo sometimes
 * leaves it null or 0 and lists the price in `charges` instead (an array, occasionally not one),
 * which the FBM app and Inventory Hub both fall back to. No price at all is null, never 0.
 */
export function labelCharge(sh: Json): number | null {
  const olc = obj(sh.outbound_label_charges);
  const direct = olc ? amount(olc.value) : amount(sh.outbound_label_charges);
  if (direct != null && direct !== 0) return direct;
  const list = Array.isArray(sh.charges) ? sh.charges : [];
  let sum = 0, seen = false;
  for (const c of list) { const v = amount(obj(c)?.value); if (v != null) { sum += v; seen = true; } }
  if (seen && Math.round(sum * 100) !== 0) return Math.round(sum * 100) / 100;
  return direct; // 0 stays 0 only when Veeqo said 0 and listed nothing else
}

export type Label = {
  id: string; veeqoOrderId: string; orderNumber: string; channel: string | null; channelType: string | null;
  cost: number | null; currency: string | null; carrier: string | null; service: string | null; tracking: string | null;
  shippedAt: Date | null; orderCreatedAt: Date | null; orderStatus: string | null;
};

/** Every label on a Veeqo order: one per allocation that has a shipment. */
export function labelsOf(order: Json): Label[] {
  const id = str(order.id), number = str(order.number);
  if (!id || !number) return [];
  const ch = obj(order.channel);
  const out: Label[] = [];
  const allocations = Array.isArray(order.allocations) ? order.allocations : [];
  for (const a of allocations) {
    const al = obj(a);
    const sh = obj(al?.shipment);
    if (!al || !sh) continue;
    const charges = obj(sh.outbound_label_charges);
    const carrier = obj(sh.carrier);
    const tracking = obj(sh.tracking_number);
    out.push({
      id: str(sh.id) ?? `allocation-${str(al.id) ?? `${id}-${out.length}`}`,
      veeqoOrderId: id, orderNumber: number,
      channel: str(ch?.name), channelType: str(ch?.type_code),
      cost: labelCharge(sh),
      currency: str(charges?.unit)?.toUpperCase() ?? null,
      carrier: str(carrier?.name) ?? str(sh.carrier_name) ?? str(sh.carrier),
      service: str(sh.service_name) ?? str(sh.short_service_name) ?? str(sh.service_type) ?? str(sh.service_carrier_name),
      tracking: str(tracking?.tracking_number) ?? str(sh.tracking_number),
      shippedAt: date(sh.created_at) ?? date(sh.shipped_at) ?? date(order.shipped_at),
      orderCreatedAt: date(order.created_at), orderStatus: str(order.status),
    });
  }
  return out;
}

/**
 * The names a Veeqo order could carry in our Order table. Veeqo's `number` is the
 * channel's own order number ("#1234" for Shopify); an order from another channel
 * (Amazon, Walmart...) is not matched by number, so a look-alike number can't collide.
 */
export function matchKeys(order: Json): string[] {
  const ch = obj(order.channel);
  const kind = `${str(ch?.type_code) ?? ""} ${str(ch?.name) ?? ""}`.toLowerCase();
  const number = str(order.number);
  const keys: string[] = [];
  if (number && (!kind.trim() || kind.includes("shopify"))) keys.push(number, number.replace(/^#/, ""), `#${number.replace(/^#/, "")}`);
  return [...new Set(keys)];
}

/** Key names and value types of a Veeqo object, with values shown only for money and status fields. Never names, addresses or emails. */
export function shapeOf(v: unknown, depth = 6, key = ""): unknown {
  if (Array.isArray(v)) return v.length ? [shapeOf(v[0], depth, key)] : [];
  const o = obj(v);
  if (o) {
    if (depth <= 0) return "{...}";
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, shapeOf(x, depth - 1, k)]));
  }
  if (/address|email|phone|url|notes?$|first_name|last_name|full_name/i.test(key)) return v === null ? null : typeof v;
  const money = /charge|cost|price|fee|refund|void|value|amount|total/i.test(key);
  const label = /status|^unit$|currency|type_code|^number$/i.test(key);
  if (money && (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && /^[\d.,$-]{1,14}$/.test(v)))) return v;
  if (label && typeof v === "string" && v.length <= 40) return v;
  return v === null ? null : typeof v;
}

// ---------- the API ----------

let lastCall = 0;
async function api(path: string, key: string): Promise<{ json: unknown; pages: number | null }> {
  for (let attempt = 0; ; attempt++) {
    // Stay well under 5 requests a second.
    const wait = lastCall + 300 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const r = await fetch(`${BASE}${path}`, { headers: { "x-api-key": key, accept: "application/json" } });
    if ((r.status === 429 || r.status >= 500) && attempt < 5) { await new Promise((res) => setTimeout(res, 2000 * (attempt + 1))); continue; }
    if (r.status === 401 || r.status === 403) throw new Error("Veeqo did not accept the API key");
    if (!r.ok) throw new Error(`Veeqo ${path.split("?")[0]}: ${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`);
    const pages = Number(r.headers.get("x-total-pages-count"));
    return { json: await r.json(), pages: Number.isFinite(pages) && pages > 0 ? pages : null };
  }
}

/** Veeqo takes times as "YYYY-MM-DD HH:MM:SS" in UTC. */
const stamp = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

async function ordersPage(key: string, page: number, filter: Record<string, string>) {
  const q = new URLSearchParams({ page_size: String(PAGE), page: String(page), ...filter });
  const { json, pages } = await api(`/orders?${q}`, key);
  if (!Array.isArray(json)) throw new Error("Veeqo returned something other than a list of orders");
  return { orders: json as Json[], pages };
}

/** One Veeqo order's labels as Veeqo holds them now (for spot-checking stored label costs). */
export async function veeqoOrderLabels(veeqoOrderId: string): Promise<Label[]> {
  const key = await veeqoKey();
  if (!key) throw new Error("Veeqo is not connected");
  const { json } = await api(`/orders/${encodeURIComponent(veeqoOrderId)}`, key);
  const o = obj(json);
  return o ? labelsOf(o) : [];
}

/** A quick call that proves the key works; returns the account's company name when Veeqo gives it. */
export async function veeqoCheck(key: string): Promise<{ who: string | null }> {
  const me = await api("/current_user", key).then((r) => obj(r.json)).catch((e) => { if (/API key/.test((e as Error).message)) throw e; return null; });
  if (!me) await api("/orders?page_size=1", key);
  const company = obj(me?.company);
  return { who: str(company?.name) ?? null };
}

// ---------- writing ----------

type Batch = { labels: Label[]; seen: string[]; keys: Map<string, string[]> };

/** Store one page of Veeqo orders: replace each order's labels, link them to our orders, and set those orders' shipping cost. */
async function storePage(orders: Json[], nameToId?: Map<string, string>): Promise<{ labels: number; changed: string[] }> {
  const b: Batch = { labels: [], seen: [], keys: new Map() };
  for (const o of orders) {
    const id = str(o.id);
    if (!id) continue;
    b.seen.push(id);
    b.keys.set(id, matchKeys(o));
    b.labels.push(...labelsOf(o));
  }
  if (!b.seen.length) return { labels: 0, changed: [] };

  // Which of our orders these are.
  let lookup = nameToId;
  if (!lookup) {
    const names = [...new Set([...b.keys.values()].flat())];
    const ours = names.length ? await prisma.order.findMany({ where: { name: { in: names } }, select: { id: true, name: true } }) : [];
    lookup = new Map(ours.map((o) => [o.name, o.id]));
  }
  const ourId = (veeqoOrderId: string) => { for (const k of b.keys.get(veeqoOrderId) ?? []) { const hit = lookup!.get(k); if (hit) return hit; } return null; };

  // Orders touched: the ones these labels belong to now, and the ones that held a label that is gone (voided).
  const before = await prisma.shippingLabel.findMany({ where: { veeqoOrderId: { in: b.seen } }, select: { id: true, orderId: true } });
  const touched = new Set<string>();
  for (const l of before) if (l.orderId) touched.add(l.orderId);
  const keep = new Set(b.labels.map((l) => l.id));
  const gone = before.filter((l) => !keep.has(l.id)).map((l) => l.id);
  if (gone.length) await prisma.shippingLabel.deleteMany({ where: { id: { in: gone } } });
  for (const l of b.labels) {
    const orderId = ourId(l.veeqoOrderId);
    if (orderId) touched.add(orderId);
    const data = { ...l, orderId, syncedAt: new Date() };
    await prisma.shippingLabel.upsert({ where: { id: l.id }, create: data, update: data });
  }
  return { labels: b.labels.length, changed: await applyLabelCosts([...touched]) };
}

/**
 * Set Order.shippingCost from the labels Veeqo holds for it: the sum of every priced
 * USD label. An order whose labels are all gone or unpriced falls back to Inventory
 * Hub's figure. Returns the ids whose cost changed.
 */
export async function applyLabelCosts(orderIds: string[]): Promise<string[]> {
  const changed: string[] = [];
  for (let i = 0; i < orderIds.length; i += 500) {
    const ids = orderIds.slice(i, i + 500);
    const [orders, sums] = await Promise.all([
      prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, shippingCost: true, shippingSource: true, hubShippingCost: true } }),
      prisma.$queryRaw<{ orderId: string; total: number; priced: number }[]>`
        SELECT "orderId", COALESCE(SUM(cost) FILTER (WHERE currency IS NULL OR currency = 'USD'), 0)::float8 AS total,
               COUNT(cost) FILTER (WHERE currency IS NULL OR currency = 'USD')::int AS priced
          FROM "ShippingLabel" WHERE "orderId" = ANY(${ids}::text[]) GROUP BY 1`,
    ]);
    const byId = new Map(sums.map((s) => [s.orderId, s]));
    for (const o of orders) {
      const s = byId.get(o.id);
      const cur = o.shippingCost == null ? null : Number(o.shippingCost);
      if (s && s.priced > 0) {
        const total = Math.round(s.total * 100) / 100;
        if (o.shippingSource === DIRECT && cur != null && Math.abs(cur - total) < 0.005) continue;
        await prisma.order.update({ where: { id: o.id }, data: { shippingCost: total, shippingSource: DIRECT } });
        if (cur == null || Math.abs(cur - total) >= 0.005) changed.push(o.id);
      } else if (o.shippingSource === DIRECT) {
        // The label was voided in Veeqo: back to what Inventory Hub says, or nothing.
        const hub = o.hubShippingCost == null ? null : Number(o.hubShippingCost);
        await prisma.order.update({ where: { id: o.id }, data: { shippingCost: hub, shippingSource: hub == null ? null : "veeqo" } });
        changed.push(o.id);
      }
    }
  }
  return changed;
}

const setting = async <T,>(key: string) => (await prisma.setting.findUnique({ where: { key } }))?.value as T | undefined;
const saveSetting = (key: string, value: object | string | boolean | number) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
const mark = (ok: boolean, rows: number, message: string | null, cursor?: string) =>
  prisma.syncStatus.upsert({ where: { source: SOURCE }, create: { source: SOURCE, ranAt: new Date(), ok, rows, message, cursor }, update: { ranAt: new Date(), ok, rows, message, ...(cursor ? { cursor } : {}) } });

/** Keep one order's structure (types, plus money and status values) so the mapping can be checked against real data. */
async function keepSample(orders: Json[]) {
  if (await setting("veeqo_sample")) return;
  const shipped = orders.find((o) => labelsOf(o).length > 0);
  if (!shipped) return;
  const shipments = (shipped.allocations as unknown[]).map((a) => obj(obj(a)?.shipment)).filter(Boolean);
  await saveSetting("veeqo_sample", { at: new Date().toISOString(), order: shapeOf({ ...shipped, allocations: undefined, line_items: undefined }, 3) as object, shipments: shapeOf(shipments, 5) as object });
}

export const HISTORY_MONTHS = 24;
type Cursor = { since: string; page: number; pages: number | null; orders: number; labels: number };

/**
 * The first load: every Veeqo order of the last 24 months, newest first, a page at a
 * time, saving its place after each page. Orders that arrive meanwhile push older ones
 * to later pages, so moving forward by page can repeat an order but never skip one.
 */
export async function veeqoHistory(opts: { budgetMs?: number } = {}): Promise<{ done: boolean; page: number; pages: number | null; changed: string[] }> {
  const key = await veeqoKey();
  if (!key) throw new Error("Veeqo is not connected");
  const t0 = Date.now(), budget = opts.budgetMs ?? 240_000;
  const saved = await setting<Cursor>("veeqo_history_cursor");
  const start = new Date(); start.setUTCMonth(start.getUTCMonth() - HISTORY_MONTHS);
  let cur: Cursor = saved?.since ? saved : { since: stamp(start), page: 1, pages: null, orders: 0, labels: 0 };
  // Newest first: a whole page older than the window means we are past it.
  const floor: number = new Date(`${cur.since.replace(" ", "T")}Z`).getTime() - 2 * 86_400_000;
  const all = await prisma.order.findMany({ select: { id: true, name: true } });
  const nameToId = new Map(all.map((o) => [o.name, o.id]));
  const changed: string[] = [];
  let done = false;
  try {
    // At least one page a run, however long the set-up took.
    for (let first = true; first || Date.now() - t0 < budget; first = false) {
      const { orders, pages }: { orders: Json[]; pages: number | null } = await ordersPage(key, cur.page, { created_at_min: cur.since });
      if (orders.length && orders.every((o) => { const d = date(o.created_at); return d != null && d.getTime() < floor; })) { done = true; break; }
      await keepSample(orders);
      const r = await storePage(orders, nameToId);
      changed.push(...r.changed);
      cur = { since: cur.since, page: cur.page + 1, pages: pages ?? cur.pages, orders: cur.orders + orders.length, labels: cur.labels + r.labels };
      await saveSetting("veeqo_history_cursor", cur);
      if (orders.length < PAGE) { done = true; break; }
    }
  } catch (e) { await mark(false, cur.labels, String((e as Error).message).slice(0, 300)); throw e; }
  if (done) await saveSetting("veeqo_history_loaded", { at: new Date().toISOString(), orders: cur.orders, labels: cur.labels });
  await mark(true, cur.labels, done ? null : `Loading history: page ${cur.page - 1}${cur.pages ? ` of ${cur.pages}` : ""}`);
  return { done, page: cur.page - 1, pages: cur.pages, changed };
}

/** Orders Veeqo changed since a moment ago (a label bought, voided, an order shipped). Returns our order ids whose cost changed. */
export async function veeqoRecent(since: Date): Promise<{ orders: number; labels: number; changed: string[] }> {
  const key = await veeqoKey();
  if (!key) throw new Error("Veeqo is not connected");
  const started = new Date();
  let n = 0, labels = 0;
  const changed: string[] = [];
  try {
    for (let page = 1; page <= 200; page++) {
      const { orders } = await ordersPage(key, page, { updated_at_min: stamp(since) });
      // If Veeqo ever ignored the filter this would walk the whole account every few minutes: stop instead.
      if (orders.length && orders.every((o) => { const d = date(o.updated_at); return d != null && d.getTime() < since.getTime() - 86_400_000; })) throw new Error("Veeqo returned orders older than asked for (updated_at_min was ignored)");
      await keepSample(orders);
      const r = await storePage(orders);
      n += orders.length; labels += r.labels; changed.push(...r.changed);
      if (orders.length < PAGE) break;
    }
  } catch (e) { await mark(false, 0, String((e as Error).message).slice(0, 300)); throw e; }
  await mark(true, await prisma.shippingLabel.count(), null, started.toISOString());
  return { orders: n, labels, changed };
}

/** Where the next "what changed" read starts: the last finished one, less a margin, at most 3 days back. */
export async function veeqoSince(marginMin = 15): Promise<Date> {
  const st = await prisma.syncStatus.findUnique({ where: { source: SOURCE } });
  const last = st?.cursor ? new Date(st.cursor).getTime() : 0;
  return new Date(Math.max(last - marginMin * 60_000, Date.now() - 3 * 86_400_000));
}

// ---------- the cross-check against Inventory Hub ----------

export type ShippingCheck = {
  labels: number; unpriced: number; matchedLabels: number; otherCurrency: number;
  both: number; same: number; differ: number; hubTotal: number; veeqoTotal: number; onlyVeeqo: number; onlyVeeqoTotal: number; onlyHub: number; onlyHubTotal: number;
  unmatched: { channel: string; labels: number; cost: number }[];
  biggest: { name: string; day: string; veeqo: number; hub: number }[];
  first: Date | null; last: Date | null;
};

/** How Veeqo's own label prices compare with what Inventory Hub reports for the same orders. */
export async function shippingCheck(): Promise<ShippingCheck> {
  const [l, o, unmatched, biggest] = await Promise.all([
    prisma.$queryRaw<{ labels: number; unpriced: number; matched: number; other: number; first: Date | null; last: Date | null }[]>`
      SELECT COUNT(*)::int labels, COUNT(*) FILTER (WHERE cost IS NULL)::int unpriced, COUNT(*) FILTER (WHERE "orderId" IS NOT NULL)::int matched,
             COUNT(*) FILTER (WHERE currency IS NOT NULL AND currency <> 'USD')::int other, MIN("shippedAt") first, MAX("shippedAt") last FROM "ShippingLabel"`,
    prisma.$queryRaw<{ both: number; same: number; hub: number; veeqo: number; onlyv: number; onlyvt: number; onlyh: number; onlyht: number }[]>`
      SELECT COUNT(*) FILTER (WHERE v AND "hubShippingCost" IS NOT NULL)::int both,
             COUNT(*) FILTER (WHERE v AND "hubShippingCost" IS NOT NULL AND ABS("shippingCost" - "hubShippingCost") < 0.01)::int same,
             COALESCE(SUM("hubShippingCost") FILTER (WHERE v AND "hubShippingCost" IS NOT NULL), 0)::float8 hub,
             COALESCE(SUM("shippingCost") FILTER (WHERE v AND "hubShippingCost" IS NOT NULL), 0)::float8 veeqo,
             COUNT(*) FILTER (WHERE v AND "hubShippingCost" IS NULL)::int onlyv,
             COALESCE(SUM("shippingCost") FILTER (WHERE v AND "hubShippingCost" IS NULL), 0)::float8 onlyvt,
             COUNT(*) FILTER (WHERE NOT v AND "hubShippingCost" IS NOT NULL)::int onlyh,
             COALESCE(SUM("hubShippingCost") FILTER (WHERE NOT v AND "hubShippingCost" IS NOT NULL), 0)::float8 onlyht
        FROM (SELECT "shippingCost", "hubShippingCost", COALESCE("shippingSource" = ${DIRECT}, false) v FROM "Order" WHERE NOT test) x`,
    prisma.$queryRaw<{ channel: string; labels: number; cost: number }[]>`
      SELECT COALESCE(channel, 'Unknown') channel, COUNT(*)::int labels, COALESCE(SUM(cost), 0)::float8 cost FROM "ShippingLabel" WHERE "orderId" IS NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 12`,
    prisma.$queryRaw<{ name: string; day: string; veeqo: number; hub: number }[]>`
      SELECT name, to_char("processedAt", 'YYYY-MM-DD') "day", "shippingCost"::float8 veeqo, "hubShippingCost"::float8 hub FROM "Order"
       WHERE "shippingSource" = ${DIRECT} AND "hubShippingCost" IS NOT NULL AND ABS("shippingCost" - "hubShippingCost") >= 0.01
       ORDER BY ABS("shippingCost" - "hubShippingCost") DESC LIMIT 10`,
  ]);
  const a = l[0], b = o[0];
  return {
    labels: a.labels, unpriced: a.unpriced, matchedLabels: a.matched, otherCurrency: a.other, first: a.first, last: a.last,
    both: b.both, same: b.same, differ: b.both - b.same, hubTotal: b.hub, veeqoTotal: b.veeqo,
    onlyVeeqo: b.onlyv, onlyVeeqoTotal: b.onlyvt, onlyHub: b.onlyh, onlyHubTotal: b.onlyht, unmatched, biggest,
  };
}
