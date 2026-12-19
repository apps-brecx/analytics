import { describe, expect, it } from "vitest";
import { scoreVisit, firstScore, currentChrome, type BotSignals } from "./bot-score";
import { BOT_AT, MAYBE_AT } from "./bot-levels";

const now = new Date("2026-12-18T15:00:00Z");
const base: BotSignals = {
  ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1",
  browser: "Safari", os: "iOS", device: "mobile", country: "US", channel: "direct", referrer: null, clickId: false, bought: false, maxStep: 3,
  engagedMs: 0, pageviews: 1, hidden: true, clicks: 0, scrolled: false, moved: null, webdriver: null, identified: false, returning: false, cluster: null, closed: true,
};

describe("bot score", () => {
  it("knows Chrome's current version", () => expect(currentChrome(now)).toBeGreaterThanOrEqual(157));
  it("named bots and headless browsers are 99", () => {
    expect(scoreVisit({ ...base, ua: "Lightpanda/1.0", browser: "Other", os: "Other" }, now).score).toBe(99);
    expect(scoreVisit({ ...base, ua: "GoogleOther" }, now).score).toBe(99);
    expect(scoreVisit({ ...base, webdriver: true }, now).score).toBe(99);
  });
  it("a phone brand with 'bot' inside its name is not a bot", () => {
    expect(scoreVisit({ ...base, ua: "Mozilla/5.0 (Linux; Android 13; CUBOT_X30) Chrome/159.0 Mobile Safari/537.36", browser: "Chrome", os: "Android" }, now).score).toBeLessThan(MAYBE_AT);
  });
  it("the Singapore look-alike crawler is a likely bot, even at its first event", () => {
    const sg = { ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36", browser: "Chrome", os: "macOS", device: "desktop", country: "SG" };
    const s = scoreVisit({ ...base, ...sg, hidden: false, cluster: { visitors: 3700, empty: 1 } }, now);
    expect(s.score).toBeGreaterThanOrEqual(BOT_AT);
    expect(s.why[0]).toMatch(/signals|look-alike/);
    // first score: same browser seen 3,700 times today doing nothing
    const fs = firstScore({ ...sg, channel: "direct", referrer: null, clickId: false }, now);
    expect(fs.score).toBeLessThan(BOT_AT); // no look-alike data loaded in a unit test
  });
  it("buyers and shoppers who add to cart are people", () => {
    expect(scoreVisit({ ...base, hidden: false, bought: true }, now).score).toBe(1);
    expect(scoreVisit({ ...base, hidden: false, maxStep: 4, country: "SG" }, now).score).toBeLessThan(BOT_AT);
  });
  it("a normal quick visitor is a person, a silent one a maybe", () => {
    expect(scoreVisit(base, now).score).toBeLessThan(MAYBE_AT);
    const silent = scoreVisit({ ...base, hidden: false }, now).score;
    expect(silent).toBeGreaterThanOrEqual(MAYBE_AT);
    expect(silent).toBeLessThan(BOT_AT);
  });
  it("an ad tap inside the Facebook app counts for a person", () => {
    expect(scoreVisit({ ...base, hidden: false, clickId: true, browser: "Facebook", channel: "meta_paid" }, now).score).toBeLessThan(MAYBE_AT);
  });
  it("a visit from today's pixel that never moved, touched or typed is a bot once it ends", () => {
    const s = scoreVisit({ ...base, moved: false, webdriver: false }, now);
    expect(s.score).toBeGreaterThanOrEqual(BOT_AT);
    expect(s.why[0]).toMatch(/Never touched/);
    expect(scoreVisit({ ...base, moved: true, webdriver: false }, now).score).toBeLessThan(MAYBE_AT);
  });
  it("reasons are plain words, biggest first", () => {
    const s = scoreVisit({ ...base, hidden: false, country: "BR", browser: "Other", os: "Other", ua: "Mozilla/5.0" }, now);
    expect(s.score).toBeGreaterThanOrEqual(BOT_AT);
    expect(s.why[0]).toBe("Not a normal browser");
  });
});
