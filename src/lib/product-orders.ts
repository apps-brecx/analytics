// A product page's Orders tab: every order with the product in the header dates and sales channels, and how people
// buy it (how many at once, alone or with other things, first time or again, how long since last time, when, from where).
// Browser-safe (no database): the page loads the orders (lib/orders-page.ts with `product`) and every figure, filter
// and table is worked out here from those rows, so they always agree.
import { NTH_BANDS, STORE_TZ, VALUE_BANDS, lineNet, lineSold, nthBand, linePromos, timeBand, valueBand, type OrderLine, type OrderRow } from "./order-list";

const cents = (v: number) => Math.round(v * 100) / 100;
const DAY = 86_400_000;

export const isFocus = (l: OrderLine) => l.focus === true;
/** Units of the product on this order in the picked dates (ledger: returns in these dates taken off). */
export const focusUnits = (o: OrderRow) => o.lines.reduce((a, l) => a + (isFocus(l) ? lineSold(l) : 0), 0);
/** What was paid for the product on this order in the picked dates, after discounts, less returns. */
export const focusSales = (o: OrderRow) => o.lines.reduce((a, l) => a + (isFocus(l) ? lineNet(l) : 0), 0);
/** Units ordered of the product (before returns), for "how many at once". */
const focusQty = (o: OrderRow) => o.lines.reduce((a, l) => a + (isFocus(l) ? l.qty : 0), 0);
export const hasOther = (o: OrderRow) => o.lines.some((l) => !isFocus(l) && (l.price > 0 || l.paid > 0));
/** Days since the same customer last bought it, or null (first time, or a guest). */
export const daysSince = (o: OrderRow) => (o.lastBefore ? (Date.parse(o.at) - Date.parse(o.lastBefore)) / DAY : null);

// ---------------------------------------------------------------- the breakdowns

export type Dim = "qty" | "alone" | "again" | "gap" | "freq" | "nth" | "source" | "value" | "weekday" | "time" | "channel" | "promo" | "with" | "state";

type Band = { key: string; label: string; tick?: string };
export const QTY_BANDS: Band[] = [{ key: "1", label: "1 unit" }, { key: "2", label: "2 units" }, { key: "3", label: "3 units" }, { key: "4", label: "4 units" }, { key: "5+", label: "5 or more", tick: "5+" }];
export const GAP_BANDS: Band[] = [
  { key: "lt15", label: "Under 15 days", tick: "<15d" }, { key: "15-30", label: "15 to 30 days", tick: "15–30" }, { key: "30-45", label: "30 to 45 days", tick: "30–45" },
  { key: "45-60", label: "45 to 60 days", tick: "45–60" }, { key: "60-90", label: "60 to 90 days", tick: "60–90" }, { key: "90-180", label: "90 to 180 days", tick: "90–180" },
  { key: "180+", label: "180 days or more", tick: "180+" },
];
const GAP_EDGES: [string, number][] = [["lt15", 15], ["15-30", 30], ["30-45", 45], ["45-60", 60], ["60-90", 90], ["90-180", 180], ["180+", Infinity]];
export const FREQ_BANDS: Band[] = [{ key: "1", label: "Once", tick: "1" }, { key: "2", label: "2 times", tick: "2" }, { key: "3", label: "3 times", tick: "3" }, { key: "4+", label: "4 or more times", tick: "4+" }];
export const AGAIN_BANDS: Band[] = [{ key: "first", label: "First time buying it" }, { key: "again", label: "Bought it before" }, { key: "guest", label: "Guest checkout (not known)" }];
export const ALONE_BANDS: Band[] = [{ key: "alone", label: "Only this product" }, { key: "with", label: "With other products" }];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const WEEKDAY_BANDS: Band[] = WEEKDAYS.map((d, i) => ({ key: String(i), label: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][i], tick: d }));
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, weekday: "short" });
export const weekday = (iso: string) => String(WEEKDAYS.indexOf(dayFmt.format(new Date(iso))));
export const NO_PROMO = "No discount";

export const qtyBand = (q: number) => (q >= 5 ? "5+" : String(Math.max(1, q)));
export const gapBand = (days: number) => GAP_EDGES.find(([, top]) => days < top)![0];
const freqBand = (n: number) => (n >= 4 ? "4+" : String(Math.max(1, n)));

/** Each buyer's orders with it in these dates (guests: their one order). */
function buyerCounts(rows: OrderRow[]): Map<string, number> {
  const by = new Map<string, number>();
  for (const o of rows) if (o.customerId) by.set(o.customerId, (by.get(o.customerId) ?? 0) + 1);
  return by;
}

/** Which keys of a breakdown one order falls under (several for promotions and "bought with"). */
export function keysOf(o: OrderRow, dim: Dim, buyers: Map<string, number>): string[] {
  switch (dim) {
    case "qty": return [qtyBand(focusQty(o))];
    case "alone": return [hasOther(o) ? "with" : "alone"];
    case "again": return [!o.customerId ? "guest" : (o.timesBefore ?? 0) > 0 ? "again" : "first"];
    case "gap": { const d = daysSince(o); return d == null ? [] : [gapBand(d)]; }
    case "freq": return [freqBand(o.customerId ? buyers.get(o.customerId) ?? 1 : 1)];
    case "nth": return [nthBand(o.nth)];
    case "source": return [o.source ?? "none"];
    case "value": return [valueBand(o.total)];
    case "weekday": return [weekday(o.at)];
    case "time": return [timeBand(o.at)];
    case "channel": return [o.channel];
    case "promo": {
      const p = [...new Set(o.lines.filter(isFocus).flatMap(linePromos))];
      return p.length ? p : [NO_PROMO];
    }
    case "with": return [...new Set(o.lines.filter((l) => !isFocus(l) && (l.price > 0 || l.paid > 0)).map((l) => l.productId ?? `t:${l.title}`))];
    case "state": return [o.state ?? "none"];
  }
}

export type Picks = Partial<Record<Dim, string>>;
export const DIMS: Dim[] = ["qty", "alone", "again", "gap", "freq", "nth", "source", "value", "weekday", "time", "channel", "promo", "with", "state"];

/** Orders matching every pick (a dim left out, when given, is ignored: that's how each table still shows all its rows). */
export function pickOrders(rows: OrderRow[], picks: Picks, skip?: Dim): OrderRow[] {
  const on = DIMS.filter((d) => d !== skip && picks[d] != null);
  if (!on.length) return rows;
  const buyers = buyerCounts(rows);
  return rows.filter((o) => on.every((d) => keysOf(o, d, buyers).includes(picks[d]!)));
}

export type FacetRow = { key: string; label: string; tick?: string; productId?: string | null; orders: number; units: number; sales: number; /** "freq" only: people in the band. */ buyers?: number };
export type Facet = { base: number; rows: FacetRow[] };

/**
 * One breakdown table for the orders matching every OTHER pick. Units and sales are this product's (in the picked dates);
 * for "bought with" they are the other product's. Fixed bands keep their order and show empty rows.
 */
export function facet(rows: OrderRow[], picks: Picks, dim: Dim): Facet {
  const base = pickOrders(rows, picks, dim);
  const buyers = buyerCounts(rows);
  const fixed: Band[] | null = dim === "qty" ? QTY_BANDS : dim === "gap" ? GAP_BANDS : dim === "freq" ? FREQ_BANDS : dim === "again" ? AGAIN_BANDS : dim === "alone" ? ALONE_BANDS
    : dim === "weekday" ? WEEKDAY_BANDS : dim === "nth" ? NTH_BANDS.map((b) => ({ key: b.value, label: b.label }))
    : dim === "value" ? VALUE_BANDS.filter((b) => b.value !== "any").map((b) => ({ key: b.value, label: b.label }))
    : dim === "time" ? Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: String(h) })) : null;
  const by = new Map<string, FacetRow>();
  if (fixed) for (const b of fixed) by.set(b.key, { key: b.key, label: b.label, tick: b.tick, orders: 0, units: 0, sales: 0 });
  for (const o of base) {
    for (const k of keysOf(o, dim, buyers)) {
      let e = by.get(k);
      if (!e) {
        const other = dim === "with" ? o.lines.find((l) => !isFocus(l) && (l.productId ?? `t:${l.title}`) === k) : null;
        e = {
          key: k, orders: 0, units: 0, sales: 0,
          label: dim === "source" ? o.sourceLabel ?? "Not known" : dim === "channel" ? o.channelName : dim === "state" ? o.state ?? "Not known" : other ? other.title : k,
          ...(other ? { productId: other.productId } : {}),
        };
        by.set(k, e);
      }
      e.orders++;
      if (dim === "with") {
        for (const l of o.lines) if (!isFocus(l) && (l.productId ?? `t:${l.title}`) === k) { e.units += lineSold(l); e.sales += lineNet(l); }
      } else { e.units += focusUnits(o); e.sales += focusSales(o); }
    }
  }
  let out = [...by.values()].map((r) => ({ ...r, sales: cents(r.sales) }));
  if (!fixed) out = out.sort((a, b) => b.orders - a.orders || b.sales - a.sales || a.label.localeCompare(b.label));
  // Buyers per "how many times" band, not orders: a buyer with 3 orders is one buyer who bought it 3 times.
  if (dim === "freq") {
    const people = new Map<string, Set<string>>();
    for (const o of base) { const k = keysOf(o, "freq", buyers)[0]; const s = people.get(k) ?? new Set<string>(); s.add(o.customerId ?? `guest:${o.id}`); people.set(k, s); }
    out = out.map((r) => ({ ...r, buyers: people.get(r.key)?.size ?? 0 }));
  }
  return { base: base.length, rows: out };
}

// ---------------------------------------------------------------- the headline figures

export type OrderFacts = {
  orders: number;
  /** People who bought it (a guest checkout counts as one buyer). */
  buyers: number;
  units: number;
  sales: number;
  ordersPerBuyer: number;
  unitsPerOrder: number;
  /** Whole order: net sales of the orders with it ÷ orders worth more than $0 (the Orders page's "Average order"). */
  aov: number;
  orderTotal: number;
  alone: number;
  /** Orders from people who had bought it before (any time, picked sales channels). */
  again: number;
  /** Orders where the customer is new to the store. */
  newCustomers: number;
  /** Middle of "days since they last bought it" over repeat orders; null under 5. */
  medianGap: number | null;
  gapOrders: number;
  discounted: number;
};

export function orderFacts(rows: OrderRow[]): OrderFacts {
  const buyers = new Set<string>();
  let guests = 0, units = 0, sales = 0, qty = 0, net = 0, paid = 0, total = 0, alone = 0, again = 0, isNew = 0, discounted = 0;
  const gaps: number[] = [];
  for (const o of rows) {
    if (o.customerId) buyers.add(o.customerId); else guests++;
    units += focusUnits(o); sales += focusSales(o); qty += focusQty(o);
    net += o.net; total += o.total; if (o.total > 0) paid++;
    if (!hasOther(o)) alone++;
    if ((o.timesBefore ?? 0) > 0) again++;
    if (o.isNew) isNew++;
    if (o.lines.some((l) => isFocus(l) && (linePromos(l).length > 0 || l.paid < l.price * l.qty - 0.004))) discounted++;
    const d = daysSince(o);
    if (d != null) gaps.push(d);
  }
  const n = rows.length, people = buyers.size + guests;
  return {
    orders: n, buyers: people, units, sales: cents(sales), ordersPerBuyer: people ? n / people : 0, unitsPerOrder: n ? qty / n : 0,
    aov: paid ? net / paid : 0, orderTotal: cents(total), alone, again, newCustomers: isNew, discounted,
    medianGap: gaps.length >= 5 ? median(gaps) : null, gapOrders: gaps.length,
  };
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Orders and units of it per day (store days), for the chart. */
export function byDay(rows: OrderRow[], days: string[]): { day: string; orders: number; units: number }[] {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: STORE_TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const by = new Map<string, { orders: number; units: number }>();
  for (const o of rows) { const d = fmt.format(new Date(o.at)); const e = by.get(d) ?? { orders: 0, units: 0 }; e.orders++; e.units += focusUnits(o); by.set(d, e); }
  return days.map((day) => ({ day, orders: by.get(day)?.orders ?? 0, units: by.get(day)?.units ?? 0 }));
}
