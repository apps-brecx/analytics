import { describe, expect, it } from "vitest";
import { compareOrder, shopVisitsOf, summarize, type OrderLift } from "./orders";

const T = Date.parse("2026-12-12T15:00:00Z");
const MIN = 60_000, DAY = 86_400_000;
const at = (ms: number) => new Date(ms).toISOString();

describe("shopVisitsOf", () => {
  it("classifies Shopify's first and last visit with our rules, once when they are the same visit", () => {
    const v = { first: { at: at(T - 2 * DAY), url: "https://syruvia.com/", ref: null, utm: { source: "facebook", medium: "paid" } }, last: { at: at(T - 10 * MIN), url: "https://syruvia.com/", ref: "https://www.google.com/", utm: null } };
    expect(shopVisitsOf({ processedAt: new Date(T), visits: v, landingSite: null, referringSite: null }).map((x) => x.channel)).toEqual(["meta_paid", "organic_search"]);
    const same = { first: v.last, last: v.last };
    expect(shopVisitsOf({ processedAt: new Date(T), visits: same, landingSite: null, referringSite: null })).toHaveLength(1);
  });
  it("falls back to the landing page when no visits were kept", () => {
    expect(shopVisitsOf({ processedAt: new Date(T), visits: null, landingSite: "https://syruvia.com/?utm_source=klaviyo&utm_medium=email", referringSite: null })[0].channel).toBe("email");
  });
});

describe("compareOrder", () => {
  const shop = [{ at: T - 2 * DAY, channel: "meta_paid" }, { at: T - 10 * MIN, channel: "direct" }];
  it("counts our visits that are neither of Shopify's two, and the sourced ones by channel", () => {
    const r = compareOrder(shop, [
      { at: T - 2 * DAY + 5 * MIN, channel: "meta_paid", visitorId: "a", url: null }, // same visit as Shopify's first
      { at: T - DAY, channel: "email", visitorId: "a", url: null },                   // Shopify left it out
      { at: T - 5 * DAY, channel: "google_paid", visitorId: "b", url: null },          // other device, left out
      { at: T - 12 * MIN, channel: "direct", visitorId: "a", url: null },              // same as Shopify's last
      { at: T - 3 * DAY, channel: "direct", visitorId: "a", url: null },               // left out, no source
    ]);
    expect(r.ours).toBe(5);
    expect(r.browsers).toBe(2);
    expect(r.extraVisits).toBe(3);
    expect(r.extraSourced.map((x) => x.channel)).toEqual(["google_paid", "email"]);
    expect(r.foundSource).toBeNull(); // Shopify had a source (Meta)
  });
  it("says when Shopify's record has no source but we saw one", () => {
    const r = compareOrder([{ at: T - 10 * MIN, channel: "direct" }], [{ at: T - DAY, channel: "affiliate", visitorId: "a", url: "https://syruvia.com/?irpid=4785823&utm_source=affiliate" }]);
    expect(r.foundSource).toEqual(["affiliate"]);
    expect(r.partner).toBe("4785823");
  });
  it("finds nothing extra when our visits are Shopify's visits", () => {
    const r = compareOrder(shop, [{ at: T - 2 * DAY, channel: "meta_paid", visitorId: "a", url: null }, { at: T - 9 * MIN, channel: "direct", visitorId: "a", url: null }]);
    expect(r.extraVisits).toBe(0);
    expect(r.extraSourced).toEqual([]);
    expect(r.foundSource).toBeNull();
    expect(r.partner).toBeNull();
  });
});

describe("summarize", () => {
  it("adds up orders, sales and visits per kind", () => {
    const base = (id: string, net: number, p: Partial<OrderLift>): OrderLift => ({ id, name: `#${id}`, at: new Date(T), net, shop: [], ours: 1, browsers: 1, extraVisits: 0, extraSourced: [], foundSource: null, partner: null, ...p });
    const s = summarize([
      base("1", 10, { extraVisits: 2, extraSourced: [{ at: 1, channel: "email" }, { at: 2, channel: "email" }] }),
      base("2", 20, { browsers: 2 }),
      base("3", 30, {}),
    ]);
    expect(s.any).toEqual({ orders: 2, sales: 30 });
    expect(s.extraSourced).toEqual({ orders: 1, sales: 10, visits: 2 });
    expect(s.multiBrowser.orders).toBe(1);
    expect(s.channels).toEqual([{ channel: "email", visits: 2, orders: 1 }]);
  });
});
