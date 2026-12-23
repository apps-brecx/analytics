import { describe, expect, it } from "vitest";
import { cleanKeys, hashEmail, hashPhone, planLink, type Candidate } from "./identity";
import { batchKeys } from "./collector";
import { checkoutIdentity } from "./live/webhooks";
import { visitProperties } from "./integrations/klaviyo-visits";

const t = (d: number) => new Date(Date.UTC(2026, 11, d));
const anon = (id: string, d = 1): Candidate => ({ id, emailHash: null, createdAt: t(d) });
const known = (id: string, e: string, d = 1): Candidate => ({ id, emailHash: e, createdAt: t(d) });
const A = "a".repeat(64), B = "b".repeat(64);

describe("planLink", () => {
  it("starts a person with the email when nothing is known", () => {
    expect(planLink([], null, A, false)).toEqual({ target: null, createWithEmail: A, mergeIds: [], setEmail: null });
  });
  it("gives the email to the oldest anonymous person and merges the other anonymous ones in", () => {
    const p = planLink([anon("y", 3), anon("x", 2)], "y", A, false);
    expect(p.target?.id).toBe("x"); expect(p.setEmail).toBe(A); expect(p.mergeIds).toEqual(["y"]);
  });
  it("joins the known person with that email and folds anonymous persons into it", () => {
    const p = planLink([known("k", A), anon("x")], "x", A, false);
    expect(p.target?.id).toBe("k"); expect(p.mergeIds).toEqual(["x"]); expect(p.setEmail).toBeNull();
  });
  it("never merges two people with different emails (shared device moves to the newest identity)", () => {
    const p = planLink([known("k1", A), known("k2", B)], "k1", B, false);
    expect(p.target?.id).toBe("k2"); expect(p.mergeIds).toEqual([]);
  });
  it("a weak key shared with someone else's person keeps the visitor where it is", () => {
    const p = planLink([known("k1", A), known("k2", B)], "k1", null, true);
    expect(p.target?.id).toBe("k1"); expect(p.mergeIds).toEqual([]);
  });
  it("a weak key joins anonymous browsers into one person", () => {
    const p = planLink([anon("x", 1), anon("y", 2)], null, null, true);
    expect(p.target?.id).toBe("x"); expect(p.mergeIds).toEqual(["y"]);
  });
});

describe("keys", () => {
  it("hashes email and phone the same way everywhere", () => {
    expect(hashEmail("  Pat@Example.COM ")).toBe(hashEmail("pat@example.com"));
    expect(hashPhone("(212) 555-0100")).toBe(hashPhone("+1 212 555 0100"));
    expect(hashPhone("12")).toBeNull();
  });
  it("drops malformed keys", () => {
    expect(cleanKeys([{ kind: "email", value: "nope" }, { kind: "customer", value: "12ab" }, { kind: "client", value: "<script>" }, { kind: "customer", value: "123" }, null]))
      .toEqual([{ kind: "customer", value: "123" }]);
  });
  it("reads keys from a pixel batch", () => {
    const keys = batchKeys({ v: "visitor0001", s: "session0001", ck: "abc-123-def", e: [
      { t: "session_start", url: "https://syruvia.com/?_kx=TOKEN.ABC" },
      { t: "identify", p: { emailHash: A, customerId: "778899" } },
    ] });
    expect(keys.map((k) => k.kind).sort()).toEqual(["client", "customer", "email", "kx"]);
  });
  it("reads identity from a checkout webhook", () => {
    expect(checkoutIdentity({ email: "x@y.com", phone: null, shipping_address: { phone: "2125550100" }, customer: { id: 55 }, note_attributes: [{ name: "_sa_vid", value: "abcdef123456" }] }))
      .toEqual({ visitorId: "abcdef123456", email: "x@y.com", phone: "2125550100", customerId: "55" });
    expect(checkoutIdentity({ note_attributes: [{ name: "_sa_vid", value: "bad id!" }] }).visitorId).toBeNull();
  });
});

describe("visitProperties", () => {
  it("describes a visit for Klaviyo", () => {
    const s = { id: "s1", profileId: "P", startedAt: t(5), endedAt: t(5), landingPage: "/products/date-syrup", channel: "meta_paid", source: "facebook", medium: "paid", campaign: "Winter", content: null, adId: "123",
      device: "mobile", browser: "Safari", country: "US", pageviews: 4, engagedMs: 95_000, maxStep: 6, orderId: null };
    const products = new Map([["date-syrup", { title: "Date Syrup", url: "https://syruvia.com/products/date-syrup", image: null }]]);
    const p = visitProperties(s, [
      { type: "product_viewed", path: "/products/date-syrup", props: {} }, { type: "product_viewed", path: "/products/date-syrup", props: {} },
      { type: "search_submitted", path: "/search", props: { q: "maple" } }, { type: "collection_viewed", path: "/collections/all", props: { handle: "all" } },
    ], products);
    expect(p["Products Viewed"]).toEqual(["Date Syrup"]);
    expect(p.Searches).toEqual(["maple"]);
    expect(p["Started Checkout"]).toBe(true);
    expect(p.Purchased).toBe(false);
    expect(p["Minutes On Site"]).toBe(1.6);
  });
});

import { DEFAULT_CONFIG, normalizeConfig } from "./tracking-config";
describe("tracking switches", () => {
  it("start with every signal and Klaviyo sync on", () => {
    expect(normalizeConfig(undefined)).toEqual(DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG.signalMatch && DEFAULT_CONFIG.shopifyBrowserId && DEFAULT_CONFIG.shopifyCheckouts && DEFAULT_CONFIG.shopifyOrders).toBe(true);
    expect(DEFAULT_CONFIG.klaviyo.sendVisits && DEFAULT_CONFIG.klaviyo.recognizeClicks).toBe(true);
  });
  it("keep Klaviyo off once the owner switched it off", () => {
    const c = normalizeConfig({ klaviyo: { sendVisits: false, recognizeClicks: false } });
    expect(c.klaviyo.sendVisits || c.klaviyo.recognizeClicks).toBe(false);
  });
  it("keep a Shopify signal off once it was switched off", () => {
    expect(normalizeConfig({ shopifyOrders: false }).shopifyOrders).toBe(false);
  });
  it("drop unknown fields and odd values", () => {
    const c = normalizeConfig({ shopifyOrders: "yes", klaviyo: { sendVisits: true, fields: ["source", "secret"], backfillDays: 5 } });
    expect(c.shopifyOrders).toBe(true); // not a yes or no: the default
    expect(c.klaviyo.fields).toEqual(["source"]);
    expect(c.klaviyo.backfillDays).toBe(30);
  });
  it("send only the chosen details to Klaviyo", () => {
    const s = { id: "s1", profileId: "P", startedAt: t(5), endedAt: t(5), landingPage: "/", channel: "direct", source: null, medium: null, campaign: null, content: null, adId: null,
      device: "mobile", browser: "Safari", country: "US", pageviews: 1, engagedMs: 0, maxStep: 1, orderId: null };
    const p = visitProperties(s, [], new Map(), ["source"]);
    expect(Object.keys(p).sort()).toEqual(["Source", "Source Detail", "Campaign", "Ad Content", "Ad ID", "Visit Ended"].sort());
  });
});

describe("browser backup ids", () => {
  it("turn a recovered earlier id into a weak browser key", async () => {
    const { batchKeys } = await import("./collector");
    const keys = batchKeys({ v: "newvisitor123", s: "s1", e: [{ t: "link", ts: 1, p: { prev: "oldvisitor456" } }] } as never);
    expect(keys).toEqual([{ kind: "browser", value: "oldvisitor456" }]);
    expect(batchKeys({ v: "same12345", s: "s1", e: [{ t: "link", ts: 1, p: { prev: "same12345" } }] } as never)).toEqual([]);
    expect(batchKeys({ v: "a12345678", s: "s1", e: [{ t: "link", ts: 1, p: { prev: "bad id!" } }] } as never)).toEqual([]);
  });
  it("never join two known people through a browser key", async () => {
    const { planLink } = await import("./identity");
    const a = { id: "A", emailHash: "a".repeat(64), createdAt: new Date(1) }, b = { id: "B", emailHash: "b".repeat(64), createdAt: new Date(2) };
    const plan = planLink([a, b], "B", null, true);
    expect(plan.target?.id).toBe("B");
    expect(plan.mergeIds).toEqual([]);
  });
});
