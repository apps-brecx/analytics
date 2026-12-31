import { describe, expect, it } from "vitest";
import { AREAS } from "./areas";
import { DIMS, GRAINS, METRICS, areaOf, atomOf, dimsFor, plan, whatIs } from "./catalog";
import { valueLabel } from "./labels";
import { checkSpec } from "./spec";

describe("report catalog", () => {
  it("every number's parts name a known area", () => {
    for (const m of METRICS) for (const alts of Object.values(m.parts)) for (const a of alts) expect(a).toMatch(/^(sales|lines|orders|ads|credit|web|pages|views|carts|searches|codes|email|expenses)\.\w+$/);
  });

  it("net sales reads from product lines only when products are used", () => {
    expect(plan("netSales", [])).toEqual({ ok: true, parts: { v: "sales.net" } });
    expect(plan("netSales", ["product"])).toEqual({ ok: true, parts: { v: "lines.net" } });
  });

  it("refuses numbers that can't be broken down, in plain words", () => {
    const p = plan("adSpend", ["product"]);
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.why).toBe("Ad spend can't be broken down by product, which only works for product sales and product page views.");
    const r = plan("roas", ["product"]);
    if (!r.ok) expect(r.why).toMatch(/^ROAS \(our model\) can't be broken down by product/);
    expect(plan("roas", ["campaign"]).ok).toBe(true);
    expect(plan("adSpend", [], "hour").ok).toBe(false);
  });

  it("lists the breakdowns a number allows", () => {
    for (const d of ["product", "sku", "salesChannel", "customerType", "referrer", "utmCampaign", "device", "state", "discountCode"]) expect(dimsFor("netSales"), d).toContain(d);
    expect(dimsFor("netSales")).not.toContain("campaign");
    for (const d of ["referrer", "city", "browser", "page", "furthestStep"]) expect(dimsFor("sessions"), d).toContain(d);
    expect(dimsFor("roas")).toEqual(["marketingChannel", "platform", "campaign", "adset", "ad", "adFormat", "campaignType", "adLandingPage"]);
    expect(dimsFor("netProfit")).toEqual([]);
  });

  it("explains every number and breakdown in one short sentence or two, with no key used twice", () => {
    const all = [...METRICS, ...DIMS, ...GRAINS];
    for (const x of all) {
      expect(x.label, x.key).toBeTruthy();
      expect(whatIs(x.key), `${x.key} needs an explainer (glossary.ts for a number, "what" for a breakdown)`).toMatch(/[.)]$/);
      expect(whatIs(x.key).length, x.key).toBeLessThan(230);
    }
    expect(new Set(all.map((x) => x.key)).size).toBe(all.length);
    for (const list of [METRICS, DIMS]) expect(list.map((x) => x.label).filter((l, i, a) => a.indexOf(l) !== i), "two options with the same name").toEqual([]);
  });

  it("has the SQL for every number and breakdown it offers", () => {
    for (const d of DIMS) for (const a of d.areas) expect(AREAS[a as "web"]?.dims[d.key], `${d.key} in ${a}`).toBeTruthy();
    const c = { b: {}, range: {}, spec: { credit: {} }, channels: [], dims: new Set(), cut: null, tied: null } as never;
    for (const m of METRICS) for (const alt of Object.values(m.parts).flat()) if (areaOf(alt) !== "expenses") expect(AREAS[areaOf(alt) as "web"].atoms(c)[atomOf(alt)], `${m.key}: ${alt}`).toBeTruthy();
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

describe("breakdown values in words", () => {
  it("names keys and says why something is missing", () => {
    expect(valueLabel("device", "mobile")).toBe("Phone");
    expect(valueLabel("trafficSource", "meta_paid")).toBe("Meta Ads");
    expect(valueLabel("referrer", "(none)")).toBe("No referrer (typed in, saved link or app)");
    expect(valueLabel("referrer", "facebook.com")).toBe("facebook.com");
    expect(valueLabel("device", "(no visit)")).toBe("Not from a website visit");
    expect(valueLabel("browser", "(unknown)")).toBe("Not known");
    expect(valueLabel("adFormat", "(unknown)")).toBe("Not tied to one ad");
    expect(valueLabel("campaignType", "(unknown)")).toBe("Not given (Meta and others)");
    expect(valueLabel("country", "US")).toBe("United States");
    expect(valueLabel("country", "unknown")).toBe("Not known");
    expect(valueLabel("ad", "google:")).toBe("Google Ads, ad not given");
    expect(valueLabel("furthestStep", "10")).toBe("Purchased");
    expect(valueLabel("googleSearch", "(hidden)")).toBe("Google keeps it private");
  });
});
