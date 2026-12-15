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
  it("uses our tracking's earlier visit on another browser when it is more than 30 minutes older", () => {
    const fv = { at: "2026-12-20T15:00:00Z", url: "https://syruvia.com/", ref: "https://www.google.com/", utm: null };
    const px = { at: new Date("2026-12-12T09:00:00Z"), channel: "meta_paid", campaign: "120211555" };
    const c = firstSource({ ...base, fv, px });
    expect(c).toMatchObject({ channel: "meta_paid", campaignId: "120211555", from: "tracking" });
  });
  it("keeps Shopify's record when our first visit is the same visit (within 30 minutes) or later", () => {
    const fv = { at: "2026-12-20T15:00:00Z", url: "https://syruvia.com/?utm_source=facebook&utm_medium=paid", ref: null, utm: null };
    expect(firstSource({ ...base, fv, px: { at: new Date("2026-12-20T14:45:00Z"), channel: "direct", campaign: null } })).toMatchObject({ channel: "meta_paid", from: "shopify" });
    expect(firstSource({ ...base, fv, px: { at: new Date("2026-12-21T10:00:00Z"), channel: "email", campaign: null } })).toMatchObject({ channel: "meta_paid", from: "shopify" });
  });
  it("prefers our tracking over a landing page with no visit time", () => {
    const px = { at: new Date("2026-12-12T09:00:00Z"), channel: "email", campaign: "Holiday drop" };
    expect(firstSource({ ...base, ls: "https://syruvia.com/", rs: "https://www.google.com/", px })).toMatchObject({ channel: "email", campaign: "Holiday drop", campaignId: null, from: "tracking" });
    expect(firstSource({ ...base, px })?.from).toBe("tracking");
  });
});
