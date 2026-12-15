import { describe, expect, it } from "vitest";
import { CARDS } from "./metrics";
import { DAILY_METRICS, MAX_LINES, cleanLayout, defaultLayout, metricHref, withChartLines } from "./home-layout";

const known = new Set(["netSales", "orders", "adSpend", "contribution", "mer", "refundRate"]);

describe("cleanLayout", () => {
  it("keeps a valid layout", () => {
    const l = defaultLayout(["netSales", "orders"]);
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

describe("chart lines", () => {
  it("every line a chart can show is a known metric, listed once", () => {
    const CARD_KEYS = new Set(CARDS.map((c) => c.key));
    expect(new Set(DAILY_METRICS).size).toBe(DAILY_METRICS.length);
    for (const k of DAILY_METRICS) expect(CARD_KEYS.has(k), k).toBe(true);
  });

  it("puts a person's ticked lines on the matching chart only", () => {
    const l = defaultLayout(["netSales"]);
    const out = withChartLines(l, { "chart-0": ["orders", "mer", "orders", "nope", "refundRate"], other: ["orders"] }, known);
    const chart = out.blocks.find((b) => b.id === "chart-0");
    expect(chart?.type === "chart" && chart.metrics).toEqual(["orders", "mer"]);
    expect(out.blocks.filter((b) => b.id !== "chart-0")).toEqual(l.blocks.filter((b) => b.id !== "chart-0"));
  });

  it("ignores junk and empty picks", () => {
    const l = defaultLayout(["netSales"]);
    expect(withChartLines(l, null, known)).toEqual(l);
    expect(withChartLines(l, "x", known)).toEqual(l);
    expect(withChartLines(l, { "chart-0": [] }, known)).toEqual(l);
    expect(withChartLines(l, { "chart-0": "orders" }, known)).toEqual(l);
  });

  it("stops at the most lines a chart shows", () => {
    const many = new Set(DAILY_METRICS);
    const out = withChartLines(defaultLayout([]), { "chart-0": [...DAILY_METRICS] }, many);
    const chart = out.blocks.find((b) => b.id === "chart-0");
    expect(chart?.type === "chart" && chart.metrics.length).toBe(MAX_LINES);
  });
});
