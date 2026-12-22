import { describe, expect, it } from "vitest";
import { byBuyer, byPromo, splitLine, UNNAMED, type DiscountOrder } from "./discount-math";

const order = (o: Partial<DiscountOrder>): DiscountOrder => ({ id: "1", isNew: true, counted: true, paid: true, gross: 100, discounts: 0, net: 100, codes: [], shipPromos: [], lines: [], ...o });
const line = (discount: number, promos: string[] = [], amounts: number[] = []) => ({ discount, promos, amounts });

describe("splitting a line's discount", () => {
  it("follows Shopify's split and always adds up to the line", () => {
    expect(splitLine(line(6, ["Bundle", "PENNY15"], [5, 1]), [])).toEqual([{ name: "Bundle", amount: 5 }, { name: "PENNY15", amount: 1 }]);
    // An edit took off half of the line: the parts shrink with it.
    expect(splitLine(line(3, ["Bundle", "PENNY15"], [5, 1]), []).reduce((a, p) => a + p.amount, 0)).toBeCloseTo(3);
  });
  it("never guesses a split it does not have", () => {
    expect(splitLine(line(5.8, ["Bundle", "PENNY15"]), [])).toEqual([{ name: "Bundle + PENNY15", amount: 5.8 }]);
    expect(splitLine(line(4), ["SAVE10"])).toEqual([{ name: "SAVE10", amount: 4 }]);
    expect(splitLine(line(4), ["SAVE10", "GIFT"])).toEqual([{ name: UNNAMED, amount: 4 }]);
    expect(splitLine(line(0, ["SAVE10"], [4]), [])).toEqual([]);
  });
});

describe("codes and promotions", () => {
  const orders = [
    order({ id: "a", discounts: 15, net: 85, codes: ["save10"], lines: [line(15, ["SAVE10", "Bundle"], [10, 5])] }),
    order({ id: "b", isNew: false, discounts: 10, net: 90, codes: ["SAVE10"], lines: [line(10, ["SAVE10"], [10])], shipPromos: ["Free shipping"] }),
    order({ id: "c", discounts: 3, net: 97 }), // no line says why
    order({ id: "d", isNew: false }),
    order({ id: "e", counted: false, paid: false, gross: 0, discounts: 2, net: -2, lines: [line(2, ["SAVE10"], [2])] }),
  ];
  const { rows, earlier } = byPromo(orders);
  it("counts a code once whatever its case, and an order under each promotion it used", () => {
    expect(rows.map((r) => [r.name, r.kind, r.orders, r.newOrders, r.sales, r.given])).toEqual([
      ["SAVE10", "code", 2, 1, 175, 20], ["Bundle", "automatic", 1, 1, 85, 5], [UNNAMED, "unnamed", 1, 1, 97, 3], ["Free shipping", "shipping", 1, 0, 90, 0],
    ]);
  });
  it("adds up to every discount in the dates", () => {
    expect(rows.reduce((a, r) => a + r.given, 0) + earlier).toBeCloseTo(orders.reduce((a, o) => a + o.discounts, 0));
  });
  it("splits customers with and without a discount, adding up to all sales", () => {
    const [n, r] = byBuyer(orders);
    expect([n.orders, n.with.orders, n.without.orders]).toEqual([2, 2, 0]);
    expect([r.orders, r.with.orders, r.without.orders, r.with.given]).toEqual([2, 1, 1, 10]);
    expect(n.with.given).toBe(20);
    expect(n.sales + r.sales).toBe(370);
  });
});
