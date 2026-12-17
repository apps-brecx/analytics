import { describe, expect, it } from "vitest";
import { accountDays, toStoreHour } from "./ads-common";

describe("toStoreHour", () => {
  it("keeps the hour when the account runs on store time", () => {
    expect(toStoreHour("2026-12-16", 13, "America/New_York", "America/New_York")).toEqual({ date: "2026-12-16", hour: 13 });
    expect(toStoreHour("2026-12-16", 13, null, "America/New_York")).toEqual({ date: "2026-12-16", hour: 13 });
  });
  it("moves an hour from another zone to store time, across midnight", () => {
    expect(toStoreHour("2026-12-16", 1, "America/Los_Angeles", "America/New_York")).toEqual({ date: "2026-12-16", hour: 4 });
    expect(toStoreHour("2026-12-16", 22, "America/Los_Angeles", "America/New_York")).toEqual({ date: "2026-12-17", hour: 1 });
    expect(toStoreHour("2026-12-16", 2, "Etc/UTC", "America/New_York")).toEqual({ date: "2026-12-15", hour: 21 });
  });
});

describe("accountDays", () => {
  it("asks for the same days on store time", () => {
    expect(accountDays("2026-12-01", "2026-12-10", "America/New_York", "America/New_York")).toEqual({ since: "2026-12-01", until: "2026-12-10" });
  });
  it("asks for a day more on each side on another time zone, never past the account's today", () => {
    expect(accountDays("2026-11-01", "2026-11-10", "America/Los_Angeles", "America/New_York")).toEqual({ since: "2026-10-31", until: "2026-11-11" });
    const far = accountDays("2099-01-01", "2099-01-02", "America/Los_Angeles", "America/New_York");
    expect(far.since).toBe("2098-12-31");
    expect(far.until < "2099-01-03").toBe(true);
  });
});

describe("mergeStats", () => {
  it("adds an ad's hours up into one row per store day and leaves reach empty", async () => {
    const { mergeStats } = await import("./meta");
    const base = { platform: "meta", accountId: "a", campaignId: "c", adsetId: "s", adId: "x", reach: 5, clicks: 1, impressions: 10, platPurchases: 1, platValue: 20, platPurchasesClick: 1, platValueClick: 20, platPurchasesView: 0, platValueView: 0, video3s: null, videoP50: null, videoP100: null };
    const out = mergeStats([
      { ...base, date: "2026-12-16", spend: 1.25 },
      { ...base, date: "2026-12-16", spend: 2.5, video3s: 3 },
      { ...base, date: "2026-12-17", spend: 4 },
    ]);
    expect(out).toHaveLength(2);
    const d16 = out.find((r) => r.date === "2026-12-16")!;
    expect(d16.spend).toBe(3.75);
    expect(d16.impressions).toBe(20);
    expect(d16.platValue).toBe(40);
    expect(d16.video3s).toBe(3);
    expect(d16.reach).toBeNull();
  });
});
