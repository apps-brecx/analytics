import { describe, expect, it } from "vitest";
import { DAILY_OPS, isDailyQuotaError, isQuotaError, msToReset, OPS_PER_PULL, pullGapMs, quotaDay } from "./google-quota";

const MIN = 60_000, HOUR = 60 * MIN;

/** A whole day of live reads (the 5-minute timer) beside other jobs using `others` requests an hour. */
function day(others: number, accounts = 1) {
  let used = 0, last = -Infinity, longest = 0;
  for (let t = 0; t < 24 * HOUR; t += 5 * MIN) {
    if (t % HOUR === 0) used += others;
    if (t - last >= pullGapMs({ used, msLeft: 24 * HOUR - t, accounts }) - MIN) {
      if (last >= 0) longest = Math.max(longest, t - last);
      used += OPS_PER_PULL * accounts; last = t;
    }
  }
  return { used, longest: longest / MIN };
}

describe("Google Ads allowance", () => {
  it("reads every 10 minutes all day on a normal day, with room to spare", () => {
    const r = day(28);
    expect(r.longest).toBe(10);
    expect(r.used).toBeLessThan(DAILY_OPS * 0.75);
  });
  it("slows down instead of running out when other jobs use far more, or with more ad accounts", () => {
    for (const r of [day(80), day(30, 3)]) {
      expect(r.used).toBeLessThan(DAILY_OPS);
      expect(r.longest).toBeLessThanOrEqual(60);
    }
  });
  it("tries once an hour when the allowance is gone", () => {
    expect(pullGapMs({ used: DAILY_OPS, msLeft: 5 * HOUR, accounts: 1 })).toBe(HOUR);
  });
  it("starts the count again at midnight Pacific", () => {
    expect(quotaDay(new Date("2026-12-22T07:59:00Z"))).toBe("2026-12-21");
    expect(quotaDay(new Date("2026-12-22T08:00:00Z"))).toBe("2026-12-22");
    expect(msToReset(new Date("2026-12-22T07:00:00Z"))).toBe(HOUR);
  });
  it("tells the day's allowance from a short-term rate limit", () => {
    const daily = { status: "RESOURCE_EXHAUSTED", message: "Resource has been exhausted (e.g. check quota)." };
    const burst = { ...daily, details: [{ errors: [{ errorCode: { quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" } }] }] };
    expect([isQuotaError(daily), isDailyQuotaError(daily), isQuotaError(burst), isDailyQuotaError(burst)]).toEqual([true, true, true, false]);
    expect(isQuotaError({ status: "INVALID_ARGUMENT" })).toBe(false);
  });
});
