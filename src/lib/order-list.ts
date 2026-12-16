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
};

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
  units: number;
  /** Discounts on the whole order that no product line carries (free shipping). */
  orderPromos: string[];
  lines: OrderLine[];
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

export type ValueBand = "any" | "lt25" | "25to50" | "50to100" | "100plus";
export const VALUE_BANDS: { value: ValueBand; label: string }[] = [
  { value: "any", label: "Any amount" },
  { value: "lt25", label: "Under $25" },
  { value: "25to50", label: "$25 to $50" },
  { value: "50to100", label: "$50 to $100" },
  { value: "100plus", label: "$100 and up" },
];
const inBand = (v: number, b: ValueBand) =>
  b === "any" || (b === "lt25" ? v < 25 : b === "25to50" ? v >= 25 && v < 50 : b === "50to100" ? v >= 50 && v < 100 : v >= 100);

export type OrderFilter = {
  q: string;
  products: string[];
  promos: string[];
  who: "all" | "new" | "returning";
  sources: string[];
  value: ValueBand;
};
export const NO_FILTER: OrderFilter = { q: "", products: [], promos: [], who: "all", sources: [], value: "any" };
export const isFiltered = (f: OrderFilter) => Boolean(f.q.trim() || f.products.length || f.promos.length || f.who !== "all" || f.sources.length || f.value !== "any");

/** A line is "in focus" when it is one of the picked products and carries one of the picked promotions (either may be empty). */
export function inFocus(l: OrderLine, f: Pick<OrderFilter, "products" | "promos">): boolean {
  if (!f.products.length && !f.promos.length) return false;
  if (f.products.length && !f.products.includes(productKey(l))) return false;
  if (f.promos.length && !linePromos(l).some((p) => f.promos.includes(p))) return false;
  return true;
}

const words = (q: string) => q.toLowerCase().replace(/#/g, "").split(/\s+/).filter(Boolean);
function findText(o: OrderRow): string {
  return [o.name, o.customerName ?? "", o.state ?? "", o.sourceLabel ?? "", o.channelName, ...orderPromos(o), ...o.lines.map((l) => `${l.title} ${l.variant ?? ""}`)].join(" ").toLowerCase().replace(/#/g, "");
}

export function filterOrders(rows: OrderRow[], f: OrderFilter): OrderRow[] {
  const w = words(f.q);
  return rows.filter((o) => {
    if (f.who === "new" && !o.isNew) return false;
    if (f.who === "returning" && o.isNew) return false;
    if (f.sources.length && !f.sources.includes(o.source ?? "none")) return false;
    if (!inBand(o.total, f.value)) return false;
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
