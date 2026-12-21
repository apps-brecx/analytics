import { describe, expect, it } from "vitest";
import { lineUnitCost, CostBook, channelFeeFor, sameAs } from "./costs";

describe("CostBook", () => {
  const d = (s: string) => new Date(s + "T00:00:00Z");
  const book = new CostBook([
    { sku: "SY-1", effectiveFrom: d("2026-01-01"), cost: 2, source: "inventory-hub" },
    { sku: "SY-1", effectiveFrom: d("2026-06-01"), cost: 2.5, source: "inventory-hub" },
    { sku: "SY-1", effectiveFrom: d("2026-06-01"), cost: 2.2, source: "manual" },
  ]);
  it("uses the cost in effect on the order date", () => {
    expect(book.costOn("sy-1", d("2026-03-01"))).toBe(2);
    expect(book.costOn("SY-1", d("2026-07-01"))).toBe(2.2); // manual wins on the same day
  });
  it("falls back to earliest known and null when unknown", () => {
    expect(book.costOn("SY-1", d("2025-01-01"))).toBe(2);
    expect(book.costOn("NOPE", d("2026-01-01"))).toBeNull();
  });
});

describe("case SKUs sold by the unit", () => {
  it("divides the case cost when the unit price is below it", () => {
    expect(lineUnitCost("BB-5719-Case-12", 3.73, 22.59)).toBe(1.8825);
    expect(lineUnitCost("SY-5568-Case-6", 4.75, 12.81)).toBe(2.135);
  });
  it("keeps the cost for a case sold as a case, and for ordinary SKUs", () => {
    expect(lineUnitCost("BB-5719-Case-12", 44.76, 22.59)).toBe(22.59);
    expect(lineUnitCost("SY-SF-Custom-6-Pack", 5, 9.6)).toBe(9.6);
    expect(lineUnitCost("BB-5719-Case-12", 0, 22.59)).toBe(22.59);
  });
});

describe("channelFeeFor", () => {
  const d = (s: string) => new Date(s + "T12:00:00Z");
  const rules = [
    { channelKeys: ["target"], pct: 15, fixed: 0, startDate: d("2025-01-01"), endDate: null },
    { channelKeys: ["temu", "etsy"], pct: 10, fixed: 0.25, startDate: d("2026-06-01"), endDate: d("2026-11-30") },
  ];
  it("takes the rule's % of products + shipping, plus the fixed amount", () => {
    expect(channelFeeFor({ channelKey: "target", processedAt: d("2026-12-01"), netSales: 19.99, shippingCharged: 0 }, rules)).toBe(3);
    expect(channelFeeFor({ channelKey: "etsy", processedAt: d("2026-07-01"), netSales: 25, shippingCharged: 5 }, rules)).toBe(3.25);
  });
  it("only applies while the rule is in effect, and only to its channels", () => {
    expect(channelFeeFor({ channelKey: "temu", processedAt: d("2026-12-10"), netSales: 30, shippingCharged: 0 }, rules)).toBeNull();
    expect(channelFeeFor({ channelKey: "temu", processedAt: d("2026-11-30"), netSales: 30, shippingCharged: 0 }, rules)).toBe(3.25);
    expect(channelFeeFor({ channelKey: "online_store", processedAt: d("2026-12-01"), netSales: 30, shippingCharged: 0 }, rules)).toBeNull();
  });
  it("charges nothing on a $0 order", () => {
    expect(channelFeeFor({ channelKey: "target", processedAt: d("2026-12-01"), netSales: 0, shippingCharged: 0 }, rules)).toBe(0);
  });
});

describe("SKUs costed from what they are made of", () => {
  it("names the parts", () => {
    expect(sameAs("F-SY-Mix-5536-HOL")).toEqual([["F-SY-Mix-5536"], ["SY-5536"]]);
    expect(sameAs("PW-SY-5505/92/676/641")).toEqual([["PW-SY-5505", "PW-SY-5592", "PW-SY-5676", "PW-SY-5641"], ["SY-5505", "SY-5592", "SY-5676", "SY-5641"]]);
    expect(sameAs("F-SY-5511/19/14")[1]).toEqual(["SY-5511", "SY-5519", "SY-5514"]);
    expect(sameAs("SY-2201-P")).toEqual([]);
  });
  it("costs them", () => {
    const at = new Date("2026-12-01");
    const book = new CostBook([
      { sku: "F-SY-Mix-5536", effectiveFrom: new Date("2026-01-01"), cost: 1.39, source: "inventory-hub" },
      { sku: "SY-5505", effectiveFrom: new Date("2026-01-01"), cost: 1.71, source: "inventory-hub" },
      { sku: "SY-5592", effectiveFrom: new Date("2026-01-01"), cost: 1.61, source: "inventory-hub" },
    ]);
    expect(book.costOn("F-SY-Mix-5536-HOL", at)).toBe(1.39);
    expect(book.costOn("PW-SY-5505/92", at)).toBe(3.32);
    expect(book.costOn("PW-SY-5505/92/676", at)).toBeNull(); // one bottle has no cost: the pack stays uncosted
    expect(book.costOn("SY-2051-HOL", at)).toBeNull();
  });
});
