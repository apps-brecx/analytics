import { describe, expect, it } from "vitest";
import { CostBook } from "./costs";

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
