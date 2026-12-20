import { describe, expect, it } from "vitest";
import { adName, detailRows, splitTotals } from "./google-detail";
import type { StatRow } from "./ads-common";

const total = (adsetId: string | null, spend: number, extra: Partial<StatRow> = {}): StatRow => ({
  platform: "google", date: "2026-12-19", accountId: "1", campaignId: "c1", adsetId, adId: null,
  spend, impressions: 1000, clicks: 50, platPurchases: 4, platValue: 120, platPurchasesClick: 4, platValueClick: 120, platPurchasesView: 1, platValueView: null, ...extra,
});
const m = (cost: number, imp: number, clk: number, conv = 0, val = 0) => ({ costMicros: String(cost * 1e6), impressions: String(imp), clicks: String(clk), conversions: conv, conversionsValue: val, viewThroughConversions: 0 });
const adRes = (ag: string, ad: string, metrics: Record<string, unknown>) => ({ segments: { date: "2026-12-19" }, campaign: { id: "c1" }, adGroup: { id: ag, name: "AG" }, adGroupAd: { ad: { id: ad } }, metrics });
const sum = (rows: StatRow[], k: keyof StatRow) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);

describe("google detail", () => {
  it("splits an ad group into its ads plus a remainder, keeping every total", () => {
    const detail = detailRows("1", [adRes("g1", "a1", m(30, 600, 30, 2, 60)), adRes("g1", "a2", m(15, 300, 15, 1, 30))], [], { ads: null, groups: null });
    const { rows, split } = splitTotals([total("g1", 50)], detail);
    expect(split).toBe(1);
    expect(rows.map((r) => r.adId)).toEqual(["a1", "a2", null]);
    for (const k of ["spend", "impressions", "clicks", "platPurchases", "platValue"] as const) expect(sum(rows, k)).toBeCloseTo(Number(total("g1", 50)[k]), 6);
  });
  it("no remainder row when the ads cover the whole ad group", () => {
    const detail = detailRows("1", [adRes("g1", "a1", m(50, 1000, 50, 4, 120))], [], { ads: null, groups: null });
    const { rows } = splitTotals([total("g1", 50, { platPurchasesView: 0 })], detail);
    expect(rows).toHaveLength(1);
    expect(rows[0].adId).toBe("a1");
  });
  it("keeps the total alone when the detail adds up to more than it", () => {
    const detail = detailRows("1", [adRes("g1", "a1", m(80, 600, 30))], [], { ads: null, groups: null });
    const { rows, kept } = splitTotals([total("g1", 50)], detail);
    expect(kept).toBe(1);
    expect(rows).toEqual([total("g1", 50)]);
  });
  it("puts Performance Max asset groups under the campaign row", () => {
    const g = { segments: { date: "2026-12-19" }, campaign: { id: "c1" }, assetGroup: { id: "ag9" }, metrics: m(40, 900, 45, 3, 100) };
    const { rows } = splitTotals([total(null, 50)], detailRows("1", [], [g], { ads: null, groups: null }));
    expect(rows.map((r) => r.adsetId)).toEqual(["ag9", null]);
    expect(sum(rows, "spend")).toBeCloseTo(50, 6);
  });
  it("uses purchases by purchase day when given", () => {
    const p = { segments: { date: "2026-12-19", conversionActionCategory: "PURCHASE" }, campaign: { id: "c1" }, adGroup: { id: "g1" }, adGroupAd: { ad: { id: "a1" } }, metrics: { conversionsByConversionDate: 2, conversionsValueByConversionDate: 70 } };
    const d = detailRows("1", [adRes("g1", "a1", m(30, 600, 30, 9, 999))], [], { ads: [p], groups: null });
    expect(d[0].platPurchases).toBe(2);
    expect(d[0].platValue).toBe(70);
    expect(d[0].platPurchasesClick).toBe(9);
  });
  it("names ads plainly", () => {
    expect(adName({ name: "Spring promo" }, "x")).toBe("Spring promo");
    expect(adName({ responsiveSearchAd: { headlines: [{ text: "Sugar-Free Syrups" }, { text: "Free Shipping" }, { text: "x" }] } }, "x")).toBe("Sugar-Free Syrups | Free Shipping");
    expect(adName({ type: "SHOPPING_PRODUCT_AD", id: "5" }, "Syrups")).toBe("Product ad · Syrups");
    expect(adName({ type: "VIDEO_RESPONSIVE_AD", id: "7" }, "x")).toBe("Video responsive ad 7");
  });
});
