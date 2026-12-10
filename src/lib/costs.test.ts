import { describe, expect, it } from "vitest";
import { lineUnitCost, CostBook } from "./costs";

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
