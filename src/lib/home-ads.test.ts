import { describe, expect, it } from "vitest";
import { minSpend, rankRows } from "./home-ads";
import { withNewBlocks, defaultLayout, type Layout } from "./home-layout";
import type { AdRow } from "./marketing";

const row = (key: string, spend: number, revenue: number, extra: Partial<AdRow> = {}): AdRow => ({
  key, id: `meta:ad:${key}`, name: key, status: "ACTIVE", thumbnail: null, parent: null, parentId: null,
  spend, impressions: spend * 100, clicks: spend, platPurchases: 0, platValue: revenue * 2, orders: revenue / 30, newOrders: 0, revenue, profit: 0, ...extra,
});

describe("rankRows", () => {
  it("leaves out rows under the minimum spend and counts them", () => {
    const r = rankRows([row("a", 500, 1500), row("b", 10, 900), row("c", 300, 100)], "roas", 810);
    expect(r.min).toBe(20);
    expect(r.small).toBe(1);
    expect(r.smallSpend).toBe(10);
    expect([...r.best, ...r.worst].map((x) => x.key)).toEqual(["a", "c"]);
  });
  it("never shows a row in both best and worst", () => {
    const rows = Array.from({ length: 7 }, (_, i) => row(`r${i}`, 100, i * 50));
    const r = rankRows(rows, "roas", 700);
    const keys = [...r.best, ...r.worst].map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(r.best[0].key).toBe("r6");
    expect(r.worst[0].key).toBe("r0");
    expect(r.best).toHaveLength(4);
    expect(r.worst).toHaveLength(3);
  });
  it("shows 5 and 5 when there are many, worst first in worst", () => {
    const rows = Array.from({ length: 20 }, (_, i) => row(`r${i}`, 100, i * 10));
    const r = rankRows(rows, "roas", 2000);
    expect(r.best.map((x) => x.key)).toEqual(["r19", "r18", "r17", "r16", "r15"]);
    expect(r.worst.map((x) => x.key)).toEqual(["r0", "r1", "r2", "r3", "r4"]);
  });
  it("ranks cost per order with lower first, and no orders as worst", () => {
    const r = rankRows([row("cheap", 100, 300), row("dear", 100, 60), row("none", 100, 0)], "cpa", 300);
    expect(r.best[0].key).toBe("cheap");
    expect(r.worst[0].key).toBe("none");
  });
  it("breaks ties with the bigger spender (more money lost on the worst side)", () => {
    const r = rankRows([row("small", 50, 0), row("big", 400, 0), row("ok", 100, 400), row("good", 100, 500)], "roas", 650);
    expect(r.worst[0].key).toBe("big");
  });
  it("min spend is 1% of spend, at least $20", () => {
    expect(minSpend(500)).toBe(20);
    expect(minSpend(6560)).toBe(66);
  });
});

describe("withNewBlocks", () => {
  const saved: Layout = { v: 1, blocks: [{ id: "chart-0", type: "chart", w: 8, title: "x", metrics: ["netSales"], style: "line", h: "m" }, { id: "worth-0", type: "worth", w: 4 }, { id: "attribution-0", type: "attribution", w: 9 }, { id: "platforms-0", type: "platforms", w: 12 }] };
  it("puts the ad sections after the Ad platforms table, once", () => {
    const l = withNewBlocks(saved);
    expect(l.blocks.map((b) => b.type)).toEqual(["chart", "worth", "attribution", "platforms", "metaAds", "googleAds"]);
    expect(l.added).toEqual(["metaAds", "googleAds"]);
    // Removed later: stays removed.
    const removed = { ...l, blocks: l.blocks.filter((b) => b.type !== "googleAds") };
    expect(withNewBlocks(removed).blocks.some((b) => b.type === "googleAds")).toBe(false);
  });
  it("goes after the chart and its side box when there is no Ad platforms table", () => {
    const l = withNewBlocks({ v: 1, blocks: saved.blocks.filter((b) => b.type !== "platforms") });
    expect(l.blocks.map((b) => b.type)).toEqual(["chart", "worth", "metaAds", "googleAds", "attribution"]);
  });
  it("leaves the standard layout as it is", () => {
    const d = defaultLayout(["netSales"]);
    expect(withNewBlocks(d).blocks).toEqual(d.blocks);
  });
});
