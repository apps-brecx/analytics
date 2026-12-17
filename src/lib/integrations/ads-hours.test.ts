import { describe, expect, it } from "vitest";
import { toStoreHour } from "./ads-common";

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
