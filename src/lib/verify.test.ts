import { describe, expect, it } from "vitest";
import { hubHasMore, lineKey, matches } from "./verify";

describe("matches", () => {
  it("needs counts to be equal", () => {
    expect(matches("int", 4513, 4513)).toBe(true);
    expect(matches("int", 4527, 4513)).toBe(false);
  });
  it("lets money differ only by rounding", () => {
    expect(matches("money", 158810.53, 158810.53)).toBe(true);
    expect(matches("money", 158811.5, 158810.53)).toBe(true); // under a cent per thousand dollars
    expect(matches("money", 159637.28, 158810.53)).toBe(false);
    expect(matches("money", 0.02, 0)).toBe(false);
  });
  it("takes a wider allowance when asked", () => {
    expect(matches("money", 101, 100, 0.02)).toBe(true);
    expect(matches("money", 103, 100, 0.02)).toBe(false);
  });
});

describe("lineKey", () => {
  it("compares items regardless of order, case and split lines", () => {
    expect(lineKey([{ sku: "SY-1", quantity: 1 }, { sku: "sy-2", quantity: 2 }, { sku: "SY-1", quantity: 1 }])).toBe(lineKey([{ sku: "SY-2", quantity: 2 }, { sku: "sy-1", quantity: 2 }]));
    expect(lineKey([{ sku: "SY-1", quantity: 1 }])).not.toBe(lineKey([{ sku: "SY-1", quantity: 2 }]));
    expect(lineKey([{ sku: null, quantity: 1 }])).toBe("(no sku) x1");
  });
});

describe("matches for shares", () => {
  it("treats percentages as equal within a tenth of a point", () => {
    expect(matches("pct", 0.9, 0.9)).toBe(true);
  });
});

describe("hubHasMore", () => {
  it("spots an order Inventory Hub counts some lines of twice", () => {
    expect(hubHasMore([{ sku: "SY-5680-Case-6", qty: 6 }, { sku: "SY-5680-Case-6", qty: 6 }], [{ sku: "sy-5680-case-6", quantity: 6 }])).toBe(true);
  });
  it("leaves a real cost difference on the same items to be reported", () => {
    expect(hubHasMore([{ sku: "SY-5599", qty: 2 }], [{ sku: "SY-5599", quantity: 2 }, { sku: null, quantity: 1 }])).toBe(false);
  });
});
