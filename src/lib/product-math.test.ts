import { describe, expect, it } from "vitest";
import { ZERO, breakEvenPrice, itemRates, perUnit, quickRead, simulate, sumEcon, unitsWords, type Econ } from "./product-math";

// 100 units at $10 full price, $2 off each, one $10 refund; label $3/unit, buyer paid $1/unit shipping; cost $3; fees $0.50; ads $1.
const e: Econ = { ...ZERO, sold: 100, gross: 1000, discounts: 200, returns: 10, cogs: 300, ordered: 100, ship: 300, shipCharged: 100, payFees: 50, ads: 100 };

describe("perUnit", () => {
  it("lays out every step and the parts add up", () => {
    const p = perUnit(e);
    expect(p.fullPrice).toBe(10);
    expect(p.netPrice).toBeCloseTo(7.9);
    expect(p.profitBeforeAds).toBeCloseTo(7.9 + 1 - 3 - 3 - 0.5);
    expect(p.profit).toBeCloseTo(p.profitBeforeAds - 1);
    expect(p.netSales).toBe(790);
    expect(p.profitTotal).toBeCloseTo(p.profit * 100);
    expect(p.margin).toBeCloseTo(p.profit / 7.9);
  });
  it("uses ordered units for order costs and sold units for the sales side", () => {
    const p = perUnit({ ...e, ordered: 50 }); // costs over 50 ordered units = double per unit
    expect(p.ship).toBe(6);
    expect(p.cost).toBe(3);
  });
  it("handles no sales", () => {
    const p = perUnit(ZERO);
    expect(p.profit).toBe(0);
    expect(p.margin).toBeNull();
  });
  it("sums rows", () => {
    expect(sumEcon([e, e]).sold).toBe(200);
  });
});

describe("shipping as the item's own cost", () => {
  // 60 units shipped alone in 50 orders ($9 a label per unit), 40 in mixed boxes where its fair share was $4.
  const mixed: Econ = { ...e, aloneOrders: 50, aloneUnits: 60, aloneShip: 540, aloneShipCharged: 30, aloneFeeOrders: 50, aloneFeeUnits: 60, aloneFees: 72, mixedUnits: 40, mixedShip: 160 };
  it("uses orders with only this product, not the split of mixed boxes", () => {
    const p = perUnit(mixed);
    expect(p.shipBasis).toBe("alone");
    expect(p.ship).toBe(9);
    expect(p.shipCharged).toBeCloseTo(0.5);
    expect(p.payFee).toBeCloseTo(1.2);
    expect(p.shipMixed).toBe(4);
    expect(p.mixedShare).toBeCloseTo(0.4);
  });
  it("only charges labels to units that had one", () => {
    expect(perUnit({ ...mixed, noShipUnits: 50 }).ship).toBeCloseTo(4.5);
  });
  it("falls back to the product's own rate, then to its fair share of mixed boxes", () => {
    const few: Econ = { ...mixed, aloneOrders: 2 };
    expect(perUnit(few, itemRates(mixed)).ship).toBe(9);
    const p = perUnit(few);
    expect(p.shipBasis).toBe("shared");
    expect(p.ship).toBe(4);
  });
});

describe("price simulator", () => {
  const p = perUnit(e);
  it("today's price gives today's profit", () => {
    expect(simulate(p, 0).profit).toBeCloseTo(p.profit);
    expect(simulate(p, 0).unitsFactor).toBeCloseTo(1);
  });
  it("cheaper means less profit per unit and more units needed", () => {
    const s = simulate(p, -0.1);
    expect(s.price).toBeCloseTo(7.11);
    expect(s.profit).toBeLessThan(p.profit);
    expect(s.unitsFactor!).toBeGreaterThan(1);
  });
  it("profit at the break-even price is zero", () => {
    const be = breakEvenPrice(p);
    expect(simulate(p, be / p.netPrice - 1).profit).toBeCloseTo(0);
    expect(breakEvenPrice(p, false)).toBeLessThan(be);
  });
});

describe("quick read", () => {
  it("leads with what a unit earns and names the biggest cost", () => {
    const r = quickRead(perUnit(e), { channels: [], customers: null, mix: null });
    expect(r[0].text).toMatch(/leaves \$1\.40 profit/);
    expect(r.some((x) => /biggest cost is/.test(x.text))).toBe(true);
  });
  it("says when costs are missing", () => {
    const r = quickRead(perUnit({ ...e, uncostedUnits: 50 }), { channels: [], customers: null, mix: null });
    expect(r.some((x) => /no product cost/.test(x.text))).toBe(true);
  });
  it("words big multiples plainly", () => {
    expect(unitsWords(1.25)).toBe("25% more units");
    expect(unitsWords(4.0)).toBe("about 4 times as many units");
    expect(unitsWords(null)).toBe("far more units");
  });
});
