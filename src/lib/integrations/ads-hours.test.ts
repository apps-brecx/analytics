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
