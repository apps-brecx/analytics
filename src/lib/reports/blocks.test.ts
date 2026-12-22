import { describe, expect, it } from "vitest";
import { Blocks, autoTitle, effective, emptySpec, toEngine } from "./blocks";
import { checkSpec } from "./spec";
import { TEMPLATES } from "./templates";

describe("report blocks", () => {
  it("every template is a valid report and every chart in it can be worked out", () => {
    for (const t of TEMPLATES) {
      const blocks = t.blocks();
      expect(Blocks.safeParse(blocks).success, t.key).toBe(true);
      for (const b of blocks) if (b.kind === "chart") {
        const r = checkSpec(toEngine(b.spec!));
        expect(r.ok ? [] : r.problems, `${t.key}: ${b.spec!.title}`).toEqual([]);
      }
    }
  });

  it("a single number has no x axis; bars split with no x move the split to x", () => {
    const s = emptySpec();
    s.q.metrics = ["netSales"]; s.chart = "number";
    expect(effective(s).x).toBeNull();
    const b = { ...emptySpec(), chart: "bars" as const, q: { ...emptySpec().q, metrics: ["netSales"], x: null, split: "product" } };
    expect(effective(b).x).toBe("product");
    expect(effective(b).split).toBeNull();
  });

  it("names a chart from what's in it", () => {
    const s = emptySpec();
    s.q.metrics = ["netSales"]; s.q.x = "day";
    expect(autoTitle(s)).toMatch(/Net sales/);
  });
});

describe("names that repeat", () => {
  it("products with the same name are told apart by their handle", async () => {
    const { distinct } = await import("./engine");
    const out = distinct([
      { key: "1", label: "Pick your flavors\x01custom-pack-sugar-free-6-pk" },
      { key: "2", label: "Pick your flavors\x01custom-pack-original-3-pk" },
      { key: "3", label: "Vanilla\x01vanilla-750" },
      { key: "4", label: "Gone product" },
    ]);
    expect(out.map((o) => o.label)).toEqual(["Pick your flavors (custom pack sugar free 6 pk)", "Pick your flavors (custom pack original 3 pk)", "Vanilla", "Gone product"]);
  });
});
