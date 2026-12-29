import { describe, expect, it } from "vitest";
import { ALL_MODELS, OVERLAPPING_MODELS, SKIP_DIRECT_MODELS, creditsFor, houseFactors, markovWeights, type Touch } from "./attribution";

const D = 86_400_000;
const now = Date.UTC(2026, 11, 9);
const touches: Touch[] = [
  { ts: now - 10 * D, channel: "meta_paid", platform: "meta", campaignId: "c1", adId: "a1" },
  { ts: now - 5 * D, channel: "email", platform: "klaviyo" },
  { ts: now - 2 * D, channel: "direct" },
  { ts: now - 1 * D, channel: "google_paid", platform: "google", campaignId: "g1" },
  { ts: now - 40 * D, channel: "tiktok_paid" }, // outside 30d window
];
const sum = (cs: { weight: number }[]) => cs.reduce((a, c) => a + c.weight, 0);

describe("rule models", () => {
  it("every model sums to exactly 1", () => {
    const w = { markov: { meta_paid: 0.5, email: 0.2, google_paid: 0.3 } };
    for (const m of ALL_MODELS) if (!OVERLAPPING_MODELS.includes(m)) expect(sum(creditsFor(m, touches, now, 30, w))).toBeCloseTo(1, 9);
  });
  it("linear paid splits across ad clicks only, and falls back to every click when there is none", () => {
    const cs = creditsFor("linear_paid", touches, now, 30);
    expect(cs.map((c) => [c.channel, c.weight]).sort()).toEqual([["google_paid", 0.5], ["meta_paid", 0.5]]);
    const organic: Touch[] = [{ ts: now - 3 * D, channel: "email" }, { ts: now - D, channel: "direct" }];
    // A direct return after the email takes nothing from it.
    expect(creditsFor("linear_paid", organic, now, 30).map((c) => [c.channel, c.weight]).sort()).toEqual([["email", 1]]);
  });
  it("triple gives each clicked channel the whole order on its last touch, leaving out direct", () => {
    const t: Touch[] = [
      { ts: now - 9 * D, channel: "meta_paid", platform: "meta", adId: "a1" },
      { ts: now - 4 * D, channel: "meta_paid", platform: "meta", adId: "a2" },
      { ts: now - 2 * D, channel: "email", platform: "klaviyo" },
      { ts: now - D, channel: "direct" },
    ];
    const cs = creditsFor("triple", t, now, 30);
    expect(cs).toHaveLength(2);
    expect(cs.find((c) => c.channel === "meta_paid")).toMatchObject({ adId: "a2", weight: 1 });
    expect(cs.find((c) => c.channel === "email")?.weight).toBe(1);
    expect(creditsFor("triple", [{ ts: now - D, channel: "direct" }], now, 30)).toEqual([expect.objectContaining({ channel: "direct", weight: 1 })]);
    expect(creditsFor("triple", [], now, 30)).toEqual([{ channel: "direct", weight: 1 }]);
  });
  it("first, last, last non-direct", () => {
    expect(creditsFor("first_click", touches, now, 30)[0].channel).toBe("meta_paid");
    expect(creditsFor("first_click", touches, now, 60)[0].channel).toBe("tiktok_paid");
    expect(creditsFor("last_click", touches, now, 30)[0].channel).toBe("google_paid");
    const t2 = [...touches.slice(0, 3)];
    expect(creditsFor("last_click", t2, now, 30)[0].channel).toBe("direct");
    expect(creditsFor("last_non_direct", t2, now, 30)[0].channel).toBe("email");
  });
  it("position gives 40/20/40", () => {
    const cs = creditsFor("position", touches, now, 30);
    expect(cs.find((c) => c.channel === "meta_paid")!.weight).toBeCloseTo(0.4);
    expect(cs.find((c) => c.channel === "google_paid")!.weight).toBeCloseTo(0.4);
    expect(cs.find((c) => c.channel === "email")!.weight).toBeCloseTo(0.2);
    expect(cs.find((c) => c.channel === "direct")).toBeUndefined();
  });
  it("direct gets credit in shared models only when the whole journey was direct", () => {
    const onlyDirect: Touch[] = [{ ts: now - 3 * D, channel: "direct" }, { ts: now - D, channel: "direct" }];
    for (const m of SKIP_DIRECT_MODELS) {
      expect(creditsFor(m, touches, now, 30).some((c) => c.channel === "direct")).toBe(false);
      expect(creditsFor(m, onlyDirect, now, 30).map((c) => c.channel)).toEqual(["direct"]);
    }
    // Literal models keep the direct visit.
    expect(creditsFor("last_click", touches, now, 30)[0].channel).toBe("google_paid");
    expect(creditsFor("last_click", [...touches, { ts: now - 1000, channel: "direct" }], now, 30)[0].channel).toBe("direct");
  });
  it("an order with no click at all goes to the channel given (Shop app orders)", () => {
    expect(creditsFor("house", [], now, 30, undefined, "shop_app")).toEqual([{ channel: "shop_app", weight: 1 }]);
  });
  it("our model gives half to the last click that isn't direct and splits the other half by the channel weights", () => {
    const t: Touch[] = [{ ts: now - 2 * D, channel: "meta_paid", adId: "a1" }, { ts: now - D, channel: "sms", platform: "klaviyo" }, { ts: now - 1000, channel: "direct" }];
    const by = Object.fromEntries(creditsFor("house", t, now, 30, { house: { meta_paid: 0.9, sms: 0.1, direct: 5 } }).map((c) => [c.channel, c.weight]));
    expect(by.sms).toBeCloseTo(0.55);
    expect(by.meta_paid).toBeCloseTo(0.45);
    expect(by.direct).toBeUndefined();
    // One channel only: all of it, as one row.
    expect(creditsFor("house", [t[1]], now, 30, { house: { sms: 0.1 } })).toEqual([expect.objectContaining({ channel: "sms", platform: "klaviyo", weight: 1 })]);
  });
  it("no touches goes to direct", () => {
    expect(creditsFor("linear", [], now, 30)).toEqual([{ channel: "direct", weight: 1 }]);
  });
});

describe("markov", () => {
  it("gives more credit to channels that convert", () => {
    const w = markovWeights([
      { channels: ["meta_paid", "email"], converted: true, count: 30 },
      { channels: ["meta_paid"], converted: false, count: 50 },
      { channels: ["email"], converted: true, count: 10 },
      { channels: ["google_paid"], converted: true, count: 20 },
      { channels: ["tiktok_paid"], converted: false, count: 100 },
    ]);
    expect(Object.values(w).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(w.tiktok_paid).toBe(0);
    expect(w.meta_paid).toBeGreaterThan(0);
    expect(w.email).toBeGreaterThan(w.google_paid * 0.5);
  });
  it("house survey correction is capped", () => {
    const h = houseFactors({ markov: { meta_paid: 0.5, email: 0.5 }, surveyShare: { meta_paid: 0.9, email: 0.1 }, clickShare: { meta_paid: 0.3, email: 0.7 }, surveyN: 1000 });
    expect(h.meta_paid).toBeCloseTo(1.0); // 0.5 x cap 2
    expect(h.email).toBeCloseTo(0.25);    // 0.5 x floor 0.5
  });
});
