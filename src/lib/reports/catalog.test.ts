import { describe, expect, it } from "vitest";
import { DIMS, METRICS, dimsFor, plan } from "./catalog";
import { checkSpec } from "./spec";

describe("report catalog", () => {
  it("every number's parts name a known area", () => {
    for (const m of METRICS) for (const alts of Object.values(m.parts)) for (const a of alts) expect(a).toMatch(/^(sales|lines|orders|ads|credit|web)\.\w+$/);
  });

  it("net sales reads from product lines only when products are used", () => {
    expect(plan("netSales", [])).toEqual({ ok: true, parts: { v: "sales.net" } });
    expect(plan("netSales", ["product"])).toEqual({ ok: true, parts: { v: "lines.net" } });
  });

  it("refuses numbers that can't be broken down, in plain words", () => {
    const p = plan("adSpend", ["product"]);
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.why).toBe("Ad spend can't be broken down by product: ad platforms only report spend by platform and campaign.");
    const r = plan("roas", ["product"]);
    if (!r.ok) expect(r.why).toMatch(/^ROAS \(our model\) can't be broken down by product/);
    expect(plan("roas", ["campaign"]).ok).toBe(true);
    expect(plan("adSpend", [], "hour").ok).toBe(false);
  });

  it("lists the breakdowns a number allows", () => {
    expect(dimsFor("netSales")).toEqual(["product", "salesChannel", "customerType"]);
    expect(dimsFor("sessions")).toEqual(DIMS.filter((d) => d.areas.includes("web")).map((d) => d.key));
  });
});

describe("report spec", () => {
  it("accepts the 4-product example", () => {
    const r = checkSpec({ metrics: ["netSales"], across: { time: "day" }, split: "product", combined: true, filters: [{ dim: "product", values: ["1", "2", "3", "4"] }] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.spec.top).toBe(10);
  });

  it("rejects unknown names and bad combinations", () => {
    expect(checkSpec({ metrics: ["nope"] }).ok).toBe(false);
    expect(checkSpec({ metrics: ["netSales"], split: "hack; DROP TABLE" }).ok).toBe(false);
    const r = checkSpec({ metrics: ["netSales", "adSpend"], split: "product" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toHaveLength(1);
    expect(checkSpec({ metrics: ["netSales"], across: { dim: "product" }, split: "product" }).ok).toBe(false);
    expect(checkSpec({ metrics: [] }).ok).toBe(false);
  });
});
