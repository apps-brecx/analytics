import { describe, expect, it } from "vitest";
import { CARDS } from "./metrics";
import { BLOCK_NAMES, COLS, DAILY_METRICS, MAX_LINES, MIN_W, NUMBER_TILES, OVERVIEW, cleanLayout, defaultLayout, metricHref, withChartLines, withNewBlocks, type Layout } from "./home-layout";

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

describe("the overview", () => {
  it("is in the standard Home once each, no narrower than allowed, filling every row", () => {
    const { blocks } = defaultLayout([]);
    for (const t of OVERVIEW) {
      expect(blocks.filter((b) => b.type === t), t).toHaveLength(1);
      expect(BLOCK_NAMES[t]).toBeTruthy();
    }
    let x = 0;
    for (const b of blocks) {
      expect(b.w, b.id).toBeGreaterThanOrEqual(MIN_W[b.type]);
      x += b.w;
      expect(x, b.id).toBeLessThanOrEqual(COLS);
      if (x === COLS) x = 0;
    }
    expect(x).toBe(0);
  });
});

describe("withNewBlocks", () => {
  const chart = { id: "chart-0", type: "chart" as const, w: 8, title: "x", metrics: ["netSales"], style: "line" as const, h: "m" as const };
  const saved: Layout = { v: 1, added: ["metaAds", "googleAds", "numbers"], blocks: [
    { id: "m", type: "metric", w: 2, metric: "orders" }, chart, { id: "worth-0", type: "worth", w: 4 }, { id: "platforms-0", type: "platforms", w: 12 },
    { id: "metaAds-0", type: "metaAds", w: 12 }, { id: "section-0", type: "heading", w: 12, title: "Mine" }, { id: "c", type: "card", w: 6, cardId: "abcdefgh1" },
  ] };
  it("gives a saved layout the overview, keeping the person's own blocks in order", () => {
    const l = withNewBlocks(saved), types = l.blocks.map((b) => b.type);
    expect(l.blocks.slice(0, 5).map((b) => b.id)).toEqual(["m", "chart-0", "todo-0", "section-0", "c"]);
    expect(types.filter((t) => (OVERVIEW as readonly string[]).includes(t))).toEqual([...OVERVIEW]);
    for (const t of ["worth", "platforms", "attribution", "metaAds", "googleAds"] as const) expect(types).not.toContain(t);
    expect(new Set(l.blocks.map((b) => b.id)).size).toBe(l.blocks.length);
    expect(cleanLayout(l, new Set(["orders", "netSales"]))).toEqual(l);
  });
  it("does it once: what a person changes afterwards stays", () => {
    const l = withNewBlocks(saved), changed: Layout = { ...l, blocks: [...l.blocks.filter((b) => b.type !== "states"), { id: "p", type: "platforms", w: 12 }] };
    expect(withNewBlocks(changed)).toEqual(changed);
  });
  it("puts What to do next beside the first chart, or on its own row when there is no room", () => {
    const w = (n: number) => withNewBlocks({ v: 1, added: ["numbers"], blocks: [{ ...chart, w: n }] }).blocks[1];
    expect(w(8)).toMatchObject({ type: "todo", w: 4 });
    expect(w(12)).toMatchObject({ type: "todo", w: 12 });
    expect(withNewBlocks({ v: 1, added: ["numbers"], blocks: [] }).blocks[0]).toMatchObject({ type: "todo", w: 12 });
  });
  it("adds the number tiles once, keeping every tile there and not repeating any", () => {
    const own = ["netSales", "metaRevenue", "orders", "aov", "adSpend", "mer", "contribution", "ncac", "emailRevenue", "smsRevenue"];
    const before: Layout = { v: 1, added: ["metaAds", "googleAds", "overview"], blocks: [...own.map((m, i) => ({ id: `m${i}`, type: "metric" as const, w: 2, metric: m })), chart, { id: "m-late", type: "metric", w: 4, metric: "units" }] };
    const l = withNewBlocks(before), tiles = l.blocks.filter((b) => b.type === "metric");
    expect(l.blocks.filter((b) => !b.id.startsWith("number-"))).toEqual(before.blocks);
    for (const m of NUMBER_TILES) expect(tiles.filter((b) => b.type === "metric" && b.metric === m), m).toHaveLength(1);
    const run = l.blocks.slice(0, l.blocks.findIndex((b) => b.type === "chart"));
    expect(run).toHaveLength(16);
    expect(run.reduce((a, b) => a + b.w, 0)).toBe(3 * COLS);
    const cut = { ...l, blocks: l.blocks.filter((b) => b.id !== "number-visitors") };
    expect(withNewBlocks(cut)).toEqual(cut);
  });
  it("leaves the standard layout as it is", () => {
    const d = defaultLayout(["netSales"]);
    expect(withNewBlocks(d)).toEqual(d);
  });
});
