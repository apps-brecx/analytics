import { describe, expect, it, vi } from "vitest";
vi.mock("../db", () => ({ prisma: {} }));
import { shopifyTouches, withShopifyVisits } from "./attribution";

const order = (visits: unknown, extra: Partial<{ landingSite: string; referringSite: string }> = {}) => ({
  processedAt: new Date("2026-12-10T00:57:08Z"), landingSite: extra.landingSite ?? null, referringSite: extra.referringSite ?? null, visits,
});
// Order #1540085108690 as Shopify records it: first came from a Meta ad on Nov 30, bought after another Meta ad click.
const metaVisits = {
  first: { at: "2026-11-30T14:58:25Z", url: "https://syruvia.com/products/syruvia-sugar-free-favorites", ref: "https://l.facebook.com/", utm: { source: "fb", medium: "paid_social", campaign: "3 for 9.99 Campaign" } },
  last: { at: "2026-12-10T00:56:06Z", url: "https://syruvia.com/products/golden-hour-set-sugar-free", ref: "http://m.facebook.com", utm: { source: "fb", medium: "paid_social", campaign: "Golden Hour Sales Campaign" } },
};

describe("shopifyTouches", () => {
  it("uses Shopify's UTM tags and real visit times when the pixel saw nothing", () => {
    const t = shopifyTouches(order(metaVisits), []);
    expect(t.map((x) => x.channel)).toEqual(["meta_paid", "meta_paid"]);
    expect(t[0].ts).toBe(Date.parse("2026-11-30T14:58:25Z"));
    expect(t[0].platform).toBe("meta");
  });
  it("Google Shopping visit with no pixel data is Google Ads, not organic search", () => {
    const v = { first: { at: "2026-12-12T20:18:57Z", url: "https://syruvia.com/pages/custom-pack", ref: "https://www.google.com/", utm: { source: "google", medium: "shopping", campaign: "24466627668" } }, last: { at: "2026-12-12T20:18:57Z", url: "https://syruvia.com/pages/custom-pack", ref: "https://www.google.com/", utm: { source: "google", medium: "shopping", campaign: "24466627668" } } };
    const t = shopifyTouches({ ...order(v), processedAt: new Date("2026-12-12T20:55:13Z") }, []);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ channel: "google_paid", campaignId: "24466627668" });
  });
  it("adds only an older first visit when the pixel saw the person", () => {
    const pixel = [{ ts: Date.parse("2026-12-09T20:00:00Z"), channel: "meta_paid" }];
    expect(shopifyTouches(order(metaVisits), pixel).map((x) => x.ts)).toEqual([Date.parse("2026-11-30T14:58:25Z"), Date.parse("2026-12-10T00:56:06Z")]);
    const recent = { first: { ...metaVisits.first, at: "2026-12-09T19:45:00Z" }, last: { ...metaVisits.last, at: "2026-12-09T20:10:00Z" } };
    expect(shopifyTouches(order(recent), pixel)).toEqual([]);
  });
  it("adds Shopify's last visit when the buying visit came well after anything the pixel saw", () => {
    const pixel = [{ ts: Date.parse("2026-12-09T20:00:00Z"), channel: "organic_search" }];
    const t = shopifyTouches(order({ first: null, last: metaVisits.last }), pixel);
    expect(t).toMatchObject([{ channel: "meta_paid", ts: Date.parse("2026-12-10T00:56:06Z") }]);
  });
  it("orders stored before visits were kept: old landing-page fallback", () => {
    const t = shopifyTouches(order(null, { landingSite: "https://syruvia.com/", referringSite: "https://www.google.com/" }), []);
    expect(t).toMatchObject([{ channel: "organic_search" }]);
  });
});

describe("withShopifyVisits", () => {
  // Real order 7794284953884: Shopify recorded a Google Shopping visit at 00:24:57; the pixel's
  // session only began on the second page (00:25:43, referrer = our own product page), so it was "direct".
  const shopping = { at: "2026-12-12T00:24:57Z", url: "https://syruvia.com/products/strawberry-boba", ref: "https://www.google.com/", utm: { source: "google", medium: "shopping", campaign: "24621953758" } };
  const o = { processedAt: new Date("2026-12-12T00:26:18Z"), landingSite: null, referringSite: null, visits: { first: shopping, last: shopping } };
  it("replaces the pixel's direct touch from the same visit with Shopify's sourced visit", () => {
    const t = withShopifyVisits(o, [{ ts: Date.parse("2026-12-12T00:25:43Z"), channel: "direct" }]);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ channel: "google_paid", campaignId: "24621953758", ts: Date.parse(shopping.at) });
  });
  it("keeps a direct visit that came back more than 30 minutes later", () => {
    const later = { ...o, processedAt: new Date("2026-12-12T01:30:00Z") };
    const t = withShopifyVisits(later, [{ ts: Date.parse("2026-12-12T01:10:00Z"), channel: "direct" }]);
    expect(t.map((x) => x.channel)).toEqual(["direct", "google_paid"]);
  });
  it("leaves sourced pixel touches alone", () => {
    const t = withShopifyVisits(o, [{ ts: Date.parse("2026-12-12T00:25:43Z"), channel: "email" }]);
    expect(t.map((x) => x.channel)).toEqual(["email"]);
  });
});
