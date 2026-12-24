import { describe, expect, it } from "vitest";
import { dailyAmounts, isShopifySpend, readFrom } from "./shopify-spend";

describe("Shopify's own marketing costs", () => {
  it("rounds each day to cents and leaves out days without a cost", () => {
    const rows = [{ day: "2026-12-08", c: "22.818" }, { day: "2026-12-09", c: null }, { day: "2026-12-10T00:00:00", c: "99.179" }];
    expect([...dailyAmounts(rows, "c", "2026-12-08", "2026-12-10")]).toEqual([["2026-12-08", 22.82], ["2026-12-10", 99.18]]);
  });
  it("refuses an answer with days missing, so stored costs are never wiped by it", () => {
    expect(() => dailyAmounts([{ day: "2026-12-08", c: "5" }], "c", "2026-12-08", "2026-12-09")).toThrow("2026-12-09");
    expect(() => dailyAmounts([], "c", "2026-12-08", "2026-12-08")).toThrow();
  });
  it("reads 13 months first, then 30 days, and catches up after a break", () => {
    expect(readFrom(undefined, "2026-12-24")).toBe("2025-11-19");
    expect(readFrom("2026-12-24", "2026-12-24")).toBe("2026-11-24");
    expect(readFrom("2026-10-31", "2026-12-24")).toBe("2026-10-01");
  });
  it("knows which costs fill themselves in", () => {
    expect(isShopifySpend({ channel: "email", label: "Shopify Email" })).toBe(true);
    expect(isShopifySpend({ channel: "affiliate", label: "Shopify Email" })).toBe(false);
  });
});
