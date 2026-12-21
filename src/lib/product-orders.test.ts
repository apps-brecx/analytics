import { describe, expect, it } from "vitest";
import type { OrderLine, OrderRow } from "./order-list";
import { facet, gapBand, keysOf, orderFacts, pickOrders, qtyBand } from "./product-orders";

const line = (p: Partial<OrderLine> & { focus: boolean }): OrderLine => ({ key: Math.random().toString(36), productId: p.focus ? "P" : "Q", title: p.focus ? "Cookie Butter" : "Pump", variant: null, qty: 1, price: 10, paid: 10, compareAt: null, promos: [], ...p });
const order = (id: string, at: string, lines: OrderLine[], o: Partial<OrderRow> = {}): OrderRow => ({
  id, name: `#${id}`, at, channel: "online_store", channelName: "Online Store", customerId: `c${id}`, customerName: null, nth: 1, isNew: true, state: "NY",
  source: "email", sourceLabel: "Email", gross: 0, discounts: 0, net: lines.reduce((a, l) => a + l.paid, 0), shipping: 0, taxes: 0,
  total: lines.reduce((a, l) => a + l.paid, 0), units: lines.reduce((a, l) => a + l.qty, 0), orderPromos: [], lines, timesBefore: 0, lastBefore: null, ...o,
});

const rows: OrderRow[] = [
  order("1", "2026-12-01T15:00:00Z", [line({ focus: true, qty: 2, paid: 16, promos: ["SAVE"] })]),
  order("2", "2026-12-02T15:00:00Z", [line({ focus: true }), line({ focus: false })], { customerId: "cA", isNew: false, nth: 3, timesBefore: 2, lastBefore: "2026-11-02T15:00:00Z" }),
  order("3", "2026-12-05T15:00:00Z", [line({ focus: true })], { customerId: "cA", isNew: false, nth: 4, timesBefore: 3, lastBefore: "2026-12-02T15:00:00Z" }),
  order("4", "2026-12-06T15:00:00Z", [line({ focus: true, qty: 6, paid: 60 })], { customerId: null }),
];

describe("product orders", () => {
  it("sums the headline figures", () => {
    const f = orderFacts(rows);
    expect(f.orders).toBe(4);
    expect(f.buyers).toBe(3); // c1, cA (twice), one guest
    expect(f.units).toBe(10);
    expect(f.sales).toBe(96);
    expect(f.alone).toBe(3);
    expect(f.again).toBe(2);
    expect(f.discounted).toBe(1);
    expect(f.unitsPerOrder).toBe(2.5);
    expect(f.medianGap).toBeNull(); // only 2 repeat orders
  });
  it("puts each order in its bands", () => {
    expect(qtyBand(7)).toBe("5+");
    expect(gapBand(3)).toBe("lt15");
    expect(gapBand(30)).toBe("30-45");
    const buyers = new Map([["cA", 2]]);
    expect(keysOf(rows[1], "again", buyers)).toEqual(["again"]);
    expect(keysOf(rows[3], "again", buyers)).toEqual(["guest"]);
    expect(keysOf(rows[1], "gap", buyers)).toEqual(["30-45"]);
    expect(keysOf(rows[0], "gap", buyers)).toEqual([]);
    expect(keysOf(rows[0], "promo", buyers)).toEqual(["SAVE"]);
    expect(keysOf(rows[1], "with", buyers)).toEqual(["Q"]);
  });
  it("filters, and keeps every row of the card being filtered", () => {
    expect(pickOrders(rows, { alone: "with" }).map((o) => o.id)).toEqual(["2"]);
    const q = facet(rows, { qty: "2" }, "qty");
    expect(q.base).toBe(4);
    expect(q.rows.map((r) => r.orders)).toEqual([2, 1, 0, 0, 1]);
    const a = facet(rows, { qty: "2" }, "alone");
    expect(a.base).toBe(1);
  });
  it("counts buyers, not orders, by how many times they ordered it", () => {
    const f = facet(rows, {}, "freq");
    expect(f.rows.find((r) => r.key === "1")?.buyers).toBe(2);
    expect(f.rows.find((r) => r.key === "2")?.buyers).toBe(1);
    expect(f.rows.find((r) => r.key === "2")?.orders).toBe(2);
  });
});
