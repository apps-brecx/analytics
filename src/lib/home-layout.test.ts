import { describe, expect, it } from "vitest";
import { cleanLayout, defaultLayout, metricHref } from "./home-layout";

const known = new Set(["netSales", "orders", "adSpend", "contribution", "mer", "refundRate"]);

describe("cleanLayout", () => {
  it("keeps a valid layout", () => {
    const l = defaultLayout(["netSales", "orders"], [{ title: "Store", metrics: ["netSales", "orders"] }]);
    expect(cleanLayout(l, known)).toEqual(l);
  });

  it("rejects junk", () => {
    expect(cleanLayout(null, known)).toBeNull();
    expect(cleanLayout({ v: 2, blocks: [] }, known)).toBeNull();
    expect(cleanLayout({ v: 1, blocks: [{ id: "x", type: "script", w: 2 }] }, known)).toBeNull();
    expect(cleanLayout({ v: 1, blocks: [{ id: "<b>", type: "heading", w: 2, title: "x" }] }, known)).toBeNull();
  });

  it("drops metrics that no longer exist and blocks left empty", () => {
    const l = cleanLayout({ v: 1, blocks: [
      { id: "a", type: "metric", w: 2, metric: "gone" },
      { id: "b", type: "table", w: 4, title: "T", metrics: ["gone", "orders"] },
      { id: "c", type: "chart", w: 6, title: "C", metrics: ["refundRate"], style: "line", h: "m" }, // no daily series
    ] }, known);
    expect(l?.blocks).toEqual([{ id: "b", type: "table", w: 4, title: "T", metrics: ["orders"] }]);
  });

  it("widens blocks below their minimum and drops repeated ids", () => {
    const l = cleanLayout({ v: 1, blocks: [
      { id: "a", type: "platforms", w: 2 },
      { id: "a", type: "heading", w: 12, title: "dup" },
    ] }, known);
    expect(l?.blocks).toEqual([{ id: "a", type: "platforms", w: 6 }]);
  });
});

describe("metricHref", () => {
  it("opens the page behind a metric and keeps the dates", () => {
    expect(metricHref({ key: "newCustomers", section: "Store" }, "?range=7d")).toBe("/customers?range=7d");
    expect(metricHref({ key: "metaRoas", section: "Meta" })).toBe("/marketing/meta");
    expect(metricHref({ key: "visitors", section: "Website" })).toBe("/site");
  });
});
