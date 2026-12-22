// The Discounts page's sums, without the database, so they can be tested on their own.

export type DiscountOrder = {
  id: string; isNew: boolean;
  /** Placed in these dates (an order from earlier can still have an edit or a refund in them). */
  counted: boolean;
  /** Counts toward the average order, the way Home counts it: placed in these dates and worth more than $0. */
  paid: boolean;
  gross: number; discounts: number; net: number; codes: string[]; shipPromos: string[];
  /** Discounts on its lines in these dates: what came off, and how Shopify split it between promotions. */
  lines: { discount: number; promos: string[]; amounts: number[] }[];
};

export type PromoKind = "code" | "automatic" | "shipping" | "unnamed";
export type PromoRow = { key: string; name: string; names: string[]; kind: PromoKind; orders: number; newOrders: number; paid: number; sales: number; gross: number; given: number };
export type BuyerRow = { key: "new" | "returning"; orders: number; paid: number; sales: number; with: { orders: number; paid: number; sales: number; given: number }; without: { orders: number; paid: number; sales: number } };

export const UNNAMED = "No name on the order";

/** One line's discount, split between its promotions the way Shopify split it. The parts always add up to the line's discount. */
export function splitLine(l: DiscountOrder["lines"][number], codes: string[]): { name: string; amount: number }[] {
  if (!l.discount) return []; // below zero when an edit takes a discounted item off
  const names = l.promos.length ? l.promos : codes.length === 1 ? codes : [];
  if (!names.length) return [{ name: UNNAMED, amount: l.discount }];
  if (names.length === 1) return [{ name: names[0], amount: l.discount }];
  const sum = l.amounts.length === names.length ? l.amounts.reduce((a, b) => a + b, 0) : 0;
  // Two promotions together and no split read from Shopify yet: shown as the pair, never guessed.
  if (!(sum > 0)) return [{ name: names.join(" + "), amount: l.discount }];
  return names.map((name, i) => ({ name, amount: (l.discount * l.amounts[i]) / sum }));
}

/** Every code and promotion: the orders placed in these dates that used it, their sales, and what it took off. */
export function byPromo(orders: DiscountOrder[]): { rows: PromoRow[]; earlier: number } {
  const by = new Map<string, PromoRow & { seen: Map<string, number> }>();
  let earlier = 0; // discounts added in these dates by edits to orders placed before them
  for (const o of orders) {
    if (!o.counted) { earlier += o.discounts; continue; }
    const isCode = new Set(o.codes.map((c) => c.toLowerCase()));
    const used = new Map<string, { name: string; kind: PromoKind; given: number }>();
    const use = (name: string, kind: PromoKind, given: number) => {
      const key = name.toLowerCase(), u = used.get(key);
      if (u) u.given += given; else used.set(key, { name, kind, given });
    };
    for (const l of o.lines) for (const p of splitLine(l, o.codes)) use(p.name, p.name === UNNAMED ? "unnamed" : isCode.has(p.name.toLowerCase()) ? "code" : "automatic", p.amount);
    // Anything the lines don't explain still shows, so the list always adds up to the order's discounts.
    const rest = o.discounts - o.lines.reduce((a, l) => a + l.discount, 0);
    if (Math.abs(rest) >= 0.01) use(UNNAMED, "unnamed", rest);
    for (const p of o.shipPromos) use(p, isCode.has(p.toLowerCase()) ? "code" : "shipping", 0);
    for (const [key, u] of used) {
      const r = by.get(key) ?? { key, name: u.name, names: [], kind: u.kind, orders: 0, newOrders: 0, paid: 0, sales: 0, gross: 0, given: 0, seen: new Map<string, number>() };
      r.orders++; r.paid += o.paid ? 1 : 0; r.newOrders += o.isNew ? 1 : 0; r.sales += o.net; r.gross += o.gross; r.given += u.given;
      r.seen.set(u.name, (r.seen.get(u.name) ?? 0) + 1);
      by.set(key, r);
    }
  }
  const rows = [...by.values()].map(({ seen, ...r }) => {
    const names = [...seen].sort((a, b) => b[1] - a[1]).map(([n]) => n); // codes work in any case; show the usual spelling
    return { ...r, name: names[0], names };
  });
  return { rows: rows.sort((a, b) => b.given - a.given || b.orders - a.orders || a.name.localeCompare(b.name)), earlier };
}

/** New and returning customers, with and without a discount. All rows together are Home's net sales, orders and discounts. */
export function byBuyer(orders: DiscountOrder[]): BuyerRow[] {
  const blank = () => ({ orders: 0, paid: 0, sales: 0 });
  const out = (["new", "returning"] as const).map((key) => ({ key, ...blank(), with: { ...blank(), given: 0 }, without: blank() }));
  for (const o of orders) {
    const r = out[o.isNew ? 0 : 1], side = o.discounts > 0 || o.lines.some((l) => l.discount > 0) || o.shipPromos.length > 0 ? r.with : r.without;
    for (const x of [r, side]) { x.orders += o.counted ? 1 : 0; x.paid += o.paid ? 1 : 0; x.sales += o.net; }
    r.with.given += o.discounts;
  }
  return out;
}
