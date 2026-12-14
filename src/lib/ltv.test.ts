import { describe, expect, it } from "vitest";
import { firstSource } from "./ltv";

const base = { fch: "online_store", fchn: "Online Store", fv: null, ls: null, rs: null };

describe("firstSource", () => {
  it("reads Shopify's first visit with its UTM tags", () => {
    const c = firstSource({ ...base, fv: { at: "2026-01-01T00:00:00Z", url: "https://syruvia.com/products/x", ref: "http://m.facebook.com/", utm: { source: "facebook", medium: "paid", campaign: "120211" } } });
    expect(c?.channel).toBe("meta_paid");
    expect(c?.campaignId).toBe("120211");
  });
  it("falls back to the landing page and referrer", () => {
    expect(firstSource({ ...base, ls: "https://syruvia.com/", rs: "https://www.google.com/" })?.channel).toBe("organic_search");
    expect(firstSource({ ...base, ls: "/collections/all?gclid=abc", rs: null })?.channel).toBe("google_paid");
  });
  it("has no source for an order with no visit on record", () => {
    expect(firstSource({ ...base, fch: "tiktok", fchn: "TikTok" })).toBeNull();
  });
});
