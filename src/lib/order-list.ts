// The Orders page's rows and the sums worked out from them. Browser-safe (no database): the page loads the rows on the
// server and every filter, total and "what else was in these orders" figure is worked out here, so they always agree.

export type OrderLine = {
  key: string;
  productId: string | null;
  title: string;
  variant: string | null;
  qty: number;
  /** Price of one unit before any discount. */
  price: number;
  /** What the customer paid for the whole line, after every discount on it. */
  paid: number;
  /** The product's "compare at" price when the order was placed; above `price` means it sold at a marked-down price. */
  compareAt: number | null;
  /** Names of the discounts on this line: automatic discount titles and discount codes. */
  promos: string[];
  /** Units sold on this line in the picked dates, from Shopify's sales ledger (order edits added, returns in these dates taken off). Missing = qty. */
  sold?: number;
  /** Net sales of this line in the picked dates from the ledger (after discounts, less returns). Missing = paid. */
  net?: number;
  /** The product a product page is about (only set on its Orders tab). */
  focus?: boolean;
};
export const lineSold = (l: OrderLine) => l.sold ?? l.qty;
export const lineNet = (l: OrderLine) => l.net ?? l.paid;

export type OrderSearch = { paid: boolean; at: string; exact: boolean; terms: { q: string; clicks: number }[]; keyword: string | null };
/** One search in a few words: “x” when it is certain, "likely “x”" when several fit, the ad's keyword when that is all Google gives. */
export function searchLabel(s: Pick<OrderSearch, "exact" | "terms" | "keyword">): string {
  if (s.terms[0]) return s.exact ? `“${s.terms[0].q}”` : `likely “${s.terms[0].q}”`;
  return s.keyword ? `ad keyword “${s.keyword}”` : "";
}

export type OrderRow = {
  id: string;
  name: string;
  /** When the order was placed (ISO). */
  at: string;
  channel: string;
  channelName: string;
  customerId: string | null;
  /** Shopper's name; null when this viewer may not see shopper details. */
  customerName: string | null;
  /** Which order this is for the customer (1 = first order). */
  nth: number;
  isNew: boolean;
  state: string | null;
  /** Marketing channel with the biggest share of credit under the picked model, e.g. "email". */
  source: string | null;
  sourceLabel: string | null;
  gross: number;
  discounts: number;
  net: number;
  shipping: number;
  taxes: number;
  total: number;
  /** Refunded in these dates (products), already taken off net and total. */
  returns?: number;
  cancelled?: boolean;
  /** What the shipping label cost the store (shipping, above, is what the customer paid). Null = no label price yet. */
  shippingCost?: number | null;
  shipped?: boolean;
  /** Google searches before the order, newest first: paid = came through a Google ad, else free Google results. */
  searches?: OrderSearch[];
  units: number;
  /** Discounts on the whole order that no product line carries (free shipping). */
  orderPromos: string[];
  lines: OrderLine[];
  /** Product page only: the customer's earlier orders with this product, and when they last bought it before this order. */
  timesBefore?: number;
  lastBefore?: string | null;
};

/** The name shown for products sold below their "compare at" price. */
export const SALE = "Sale price";

/** Products are grouped by name: the store has several products with the same name (four "Pick your flavors" packs), which read as one product to people. */
export const productKey = (l: Pick<OrderLine, "title">) => l.title.trim().toLowerCase().replace(/\s+/g, " ");
export const isOnSale = (l: Pick<OrderLine, "compareAt" | "price">) => l.compareAt != null && l.compareAt > l.price + 0.004;
export const linePromos = (l: OrderLine): string[] => (isOnSale(l) ? [SALE, ...l.promos] : l.promos);
export function orderPromos(o: OrderRow): string[] {
  const s = new Set<string>();
  for (const l of o.lines) for (const p of linePromos(l)) s.add(p);
  for (const p of o.orderPromos) s.add(p);
  return [...s];
}

export type ValueBand = "any" | "lt25" | "25to50" | "50to75" | "75to100" | "100to150" | "150plus";
/** Order total bands (what the customer was charged, like the Total column). */
export const VALUE_BANDS: { value: ValueBand; label: string }[] = [
  { value: "any", label: "Any amount" },
  { value: "lt25", label: "Under $25" },
  { value: "25to50", label: "$25 to $50" },
  { value: "50to75", label: "$50 to $75" },
  { value: "75to100", label: "$75 to $100" },
  { value: "100to150", label: "$100 to $150" },
  { value: "150plus", label: "$150 and up" },
];
const VALUE_EDGES: [Exclude<ValueBand, "any">, number][] = [["lt25", 25], ["25to50", 50], ["50to75", 75], ["75to100", 100], ["100to150", 150], ["150plus", Infinity]];
export const valueBand = (total: number): Exclude<ValueBand, "any"> => VALUE_EDGES.find(([, top]) => total < top)![0];

/** Items per order (units on the order). */
export const ITEM_BANDS: { value: string; label: string; min: number; max: number }[] = [
  { value: "1", label: "1 item", min: 1, max: 1 },
  { value: "2", label: "2 items", min: 2, max: 2 },
  { value: "3", label: "3 items", min: 3, max: 3 },
  { value: "4-5", label: "4 to 5 items", min: 4, max: 5 },
  { value: "6-8", label: "6 to 8 items", min: 6, max: 8 },
  { value: "9+", label: "9 or more items", min: 9, max: Infinity },
];
export const itemBand = (units: number) => (ITEM_BANDS.find((b) => units <= b.max) ?? ITEM_BANDS[0]).value;

/** Which order this is for the customer. */
export const NTH_BANDS: { value: string; label: string; max: number }[] = [
  { value: "1", label: "1st order (new)", max: 1 },
  { value: "2", label: "2nd order", max: 2 },
  { value: "3", label: "3rd order", max: 3 },
  { value: "4-5", label: "4th to 5th order", max: 5 },
  { value: "6-9", label: "6th to 9th order", max: 9 },
  { value: "10+", label: "10th order or later", max: Infinity },
];
export const nthBand = (nth: number) => (NTH_BANDS.find((b) => Math.max(1, nth) <= b.max) ?? NTH_BANDS[0]).value;

/** Time of day in store time, by hour ("0".."23"). */
export const STORE_TZ = "America/New_York";
const hr = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "am" : "pm"}`;
export const hourLabel = (h: number) => `${hr(h)} to ${hr((h + 1) % 24)}`;
export const TIME_BANDS: { value: string; label: string }[] = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }));
const hourFmt = new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, hour: "numeric", hourCycle: "h23" });
export const storeHour = (iso: string) => Number(hourFmt.format(new Date(iso))) % 24;
export const timeBand = (iso: string) => String(storeHour(iso));

const inBand = (v: number, b: ValueBand) => b === "any" || valueBand(v) === b;

export type OrderFilter = {
  q: string;
  products: string[];
  promos: string[];
  who: "all" | "new" | "returning";
  sources: string[];
  value: ValueBand;
  /** ITEM_BANDS value or "any". */
  items: string;
  /** NTH_BANDS value or "any". */
  nth: string;
  /** Store hour ("0".."23") or "any". */
  time: string;
};
export const NO_FILTER: OrderFilter = { q: "", products: [], promos: [], who: "all", sources: [], value: "any", items: "any", nth: "any", time: "any" };
export const isFiltered = (f: OrderFilter) => Boolean(
  f.q.trim() || f.products.length || f.promos.length || f.who !== "all" || f.sources.length || f.value !== "any" || f.items !== "any" || f.nth !== "any" || f.time !== "any",
);

/** A line is "in focus" when it is one of the picked products and carries one of the picked promotions (either may be empty). */
export function inFocus(l: OrderLine, f: Pick<OrderFilter, "products" | "promos">): boolean {
  if (!f.products.length && !f.promos.length) return false;
  if (f.products.length && !f.products.includes(productKey(l))) return false;
  if (f.promos.length && !linePromos(l).some((p) => f.promos.includes(p))) return false;
  return true;
}

const words = (q: string) => q.toLowerCase().replace(/#/g, "").split(/\s+/).filter(Boolean);
function findText(o: OrderRow): string {
  return [o.name, o.customerName ?? "", o.state ?? "", o.sourceLabel ?? "", o.channelName, ...orderPromos(o), ...(o.searches ?? []).flatMap((s) => [...s.terms.map((t) => t.q), s.keyword ?? ""]), ...o.lines.map((l) => `${l.title} ${l.variant ?? ""}`)].join(" ").toLowerCase().replace(/#/g, "");
}

export function filterOrders(rows: OrderRow[], f: OrderFilter): OrderRow[] {
  const w = words(f.q);
  return rows.filter((o) => {
    if (f.who === "new" && !o.isNew) return false;
    if (f.who === "returning" && o.isNew) return false;
    if (f.sources.length && !f.sources.includes(o.source ?? "none")) return false;
    if (!inBand(o.total, f.value)) return false;
    if (f.items !== "any" && itemBand(o.units) !== f.items) return false;
    if (f.nth !== "any" && nthBand(o.nth) !== f.nth) return false;
    if (f.time !== "any" && timeBand(o.at) !== f.time) return false;
    if (f.products.length || f.promos.length) {
      const lineHit = o.lines.some((l) => inFocus(l, f));
      // A whole-order discount (free shipping) matches its orders when no product is picked.
      const orderHit = !f.products.length && f.promos.some((p) => o.orderPromos.includes(p));
      if (!lineHit && !orderHit) return false;
    }
    if (w.length) { const t = findText(o); if (!w.every((x) => t.includes(x))) return false; }
    return true;
  });
}

const cents = (v: number) => Math.round(v * 100) / 100;

export type Totals = { orders: number; total: number; net: number; units: number; newCustomers: number; aov: number; unitsPerOrder: number };
/** Units of every product sold on these orders in the picked dates (ledger), the "Products sold" figure. */
export const unitsSold = (rows: OrderRow[]) => rows.reduce((a, o) => a + o.lines.reduce((b, l) => b + lineSold(l), 0), 0);

export function totals(rows: OrderRow[]): Totals {
  let total = 0, net = 0, units = 0, paidOrders = 0;
  const firsts = new Set<string>();
  for (const o of rows) {
    total += o.total; net += o.net; units += o.units;
    // Counted like Home: customers whose first order is here (guest orders have no customer to count).
    if (o.isNew && o.customerId) firsts.add(o.customerId);
    if (o.total > 0) paidOrders++;
  }
  return { orders: rows.length, total: cents(total), net: cents(net), units, newCustomers: firsts.size, aov: paidOrders ? net / paidOrders : 0, unitsPerOrder: rows.length ? units / rows.length : 0 };
}

export type OtherProduct = { key: string; productId: string | null; title: string; orders: number; units: number; sales: number };
export type BoughtWith = {
  orders: number; focusUnits: number; focusSales: number;
  withOther: number; otherUnits: number; otherSales: number;
  onlyFocus: number;
  others: OtherProduct[];
};

/**
 * For orders that have the picked products/promotions: how many also had something else, and what.
 * Sales are what customers paid for the lines, after discounts (before shipping and tax).
 */
export function boughtWith(rows: OrderRow[], f: Pick<OrderFilter, "products" | "promos">): BoughtWith | null {
  if (!f.products.length && !f.promos.length) return null;
  const out: BoughtWith = { orders: 0, focusUnits: 0, focusSales: 0, withOther: 0, otherUnits: 0, otherSales: 0, onlyFocus: 0, others: [] };
  const by = new Map<string, OtherProduct & { seen: Set<string> }>();
  for (const o of rows) {
    const focus = o.lines.filter((l) => inFocus(l, f));
    if (!focus.length) continue;
    out.orders++;
    for (const l of focus) { out.focusUnits += l.qty; out.focusSales += l.paid; }
    const rest = o.lines.filter((l) => !inFocus(l, f));
    if (!rest.length) { out.onlyFocus++; continue; }
    out.withOther++;
    for (const l of rest) {
      out.otherUnits += l.qty; out.otherSales += l.paid;
      const k = productKey(l);
      const e = by.get(k) ?? { key: k, productId: l.productId, title: l.title, orders: 0, units: 0, sales: 0, seen: new Set<string>() };
      e.units += l.qty; e.sales += l.paid;
      if (!e.seen.has(o.id)) { e.seen.add(o.id); e.orders++; }
      by.set(k, e);
    }
  }
  out.focusSales = cents(out.focusSales); out.otherSales = cents(out.otherSales);
  out.others = [...by.values()].map((e) => ({ key: e.key, productId: e.productId, title: e.title, orders: e.orders, units: e.units, sales: cents(e.sales) })).sort((a, b) => b.sales - a.sales || b.units - a.units);
  return out;
}

/** Each product sold in these orders, for the product picker: most units first. */
export function productOptions(rows: OrderRow[]): { key: string; productId: string | null; title: string; units: number; orders: number; onSale: boolean }[] {
  const by = new Map<string, { key: string; productId: string | null; title: string; units: number; orders: number; onSale: boolean; seen: Set<string> }>();
  for (const o of rows) for (const l of o.lines) {
    const k = productKey(l);
    const e = by.get(k) ?? { key: k, productId: l.productId, title: l.title, units: 0, orders: 0, onSale: false, seen: new Set<string>() };
    e.units += l.qty;
    if (isOnSale(l)) e.onSale = true;
    if (!e.seen.has(o.id)) { e.seen.add(o.id); e.orders++; }
    by.set(k, e);
  }
  return [...by.values()].map((e) => ({ key: e.key, productId: e.productId, title: e.title, units: e.units, orders: e.orders, onSale: e.onSale })).sort((a, b) => b.units - a.units || a.title.localeCompare(b.title));
}

/** Each promotion used in these orders, for the promotion picker: automatic discounts and the sale price first, then codes. */
export function promoOptions(rows: OrderRow[], codes: Set<string>): { name: string; orders: number; kind: "sale" | "automatic" | "code" | "shipping" }[] {
  const by = new Map<string, { name: string; orders: number; kind: "sale" | "automatic" | "code" | "shipping" }>();
  for (const o of rows) {
    const lineLevel = new Set(o.lines.flatMap(linePromos));
    for (const p of orderPromos(o)) {
      const kind = p === SALE ? "sale" : codes.has(p) ? "code" : lineLevel.has(p) ? "automatic" : "shipping";
      const e = by.get(p) ?? { name: p, orders: 0, kind };
      e.orders++;
      by.set(p, e);
    }
  }
  const rank = { sale: 0, automatic: 1, shipping: 2, code: 3 } as const;
  return [...by.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || b.orders - a.orders || a.name.localeCompare(b.name));
}

export type BreakdownDim = "source" | "items" | "nth" | "value" | "time" | "product";
export type BreakdownRow = { key: string; label: string; productId?: string | null; orders: number; sales: number; units: number };
export type Breakdown = { base: number; rows: BreakdownRow[] };

/** The filter with one breakdown's own choice taken off, so its table still shows every row (the picked one highlighted). */
function without(f: OrderFilter, dim: BreakdownDim): OrderFilter {
  switch (dim) {
    case "source": return { ...f, sources: [] };
    case "items": return { ...f, items: "any" };
    case "nth": return { ...f, nth: "any", who: "all" };
    case "value": return { ...f, value: "any" };
    case "time": return { ...f, time: "any" };
    case "product": return { ...f, products: [] };
  }
}

/**
 * One breakdown table for the orders that match every other filter. `base` is that order count; each row's orders add up
 * to it (products excepted: an order with two products counts under both). Sales = the order Total column (what customers
 * were charged, less refunds in these dates); for products, what was paid for that product's lines.
 */
export function breakdown(rows: OrderRow[], f: OrderFilter, dim: BreakdownDim): Breakdown {
  const base = filterOrders(rows, without(f, dim));
  const fixed = dim === "items" ? ITEM_BANDS : dim === "nth" ? NTH_BANDS : dim === "time" ? TIME_BANDS : dim === "value" ? VALUE_BANDS.filter((b) => b.value !== "any") : null;
  const by = new Map<string, BreakdownRow>();
  if (fixed) for (const b of fixed) by.set(b.value, { key: b.value, label: b.label, orders: 0, sales: 0, units: 0 });
  const add = (key: string, label: string, sales: number, units: number, productId?: string | null) => {
    const e = by.get(key) ?? { key, label, orders: 0, sales: 0, units: 0, ...(productId !== undefined ? { productId } : {}) };
    e.orders++; e.sales += sales; e.units += units;
    by.set(key, e);
  };
  for (const o of base) {
    if (dim === "product") {
      const per = new Map<string, { title: string; productId: string | null; paid: number; qty: number }>();
      for (const l of o.lines) {
        const k = productKey(l);
        const e = per.get(k) ?? { title: l.title, productId: l.productId, paid: 0, qty: 0 };
        e.paid += lineNet(l); e.qty += lineSold(l);
        per.set(k, e);
      }
      // An order whose only units of a product were returned in these dates doesn't count as an order with it.
      for (const [k, e] of per) if (e.qty > 0 || e.paid > 0) add(k, e.title, e.paid, e.qty, e.productId);
      continue;
    }
    const key = dim === "source" ? o.source ?? "none" : dim === "items" ? itemBand(o.units) : dim === "nth" ? nthBand(o.nth) : dim === "time" ? timeBand(o.at) : valueBand(o.total);
    add(key, dim === "source" ? o.sourceLabel ?? "Not known" : key, o.total, o.units);
  }
  let out = [...by.values()].map((r) => ({ ...r, sales: cents(r.sales) }));
  if (!fixed) out = out.sort(dim === "product"
    ? (a, b) => b.units - a.units || b.sales - a.sales || a.label.localeCompare(b.label)
    : (a, b) => b.orders - a.orders || b.sales - a.sales || a.label.localeCompare(b.label));
  return { base: base.length, rows: out };
}
