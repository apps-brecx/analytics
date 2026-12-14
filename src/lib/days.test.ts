import { describe, expect, it } from "vitest";
import { addMonths, addMonthsToDay, daysInMonth, fmtRange, isDayKey, parseDayInput, previousYear, rangeForPreset, weekday } from "./days";
import { presetRange } from "./tz";

describe("days", () => {
  it("knows real days from made-up ones", () => {
    expect(isDayKey("2026-12-14")).toBe(true);
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("2026-13-01")).toBe(false);
    expect(isDayKey("12/14/2026")).toBe(false);
    expect(isDayKey(undefined)).toBe(false);
  });
  it("turns presets into dates", () => {
    const t = "2026-12-14";
    expect(rangeForPreset("7d", t)).toEqual({ from: "2026-12-08", to: t });
    expect(rangeForPreset("30d", t)).toEqual({ from: "2026-11-15", to: t });
    expect(rangeForPreset("mtd", t)).toEqual({ from: "2026-12-01", to: t });
    expect(rangeForPreset("qtd", t)).toEqual({ from: "2026-10-01", to: t });
    expect(rangeForPreset("qtd", "2026-03-31")).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(rangeForPreset("ytd", t)).toEqual({ from: "2026-01-01", to: t });
    expect(rangeForPreset("yesterday", "2026-01-01")).toEqual({ from: "2025-12-31", to: "2025-12-31" });
  });
  it("uses the store's day, not UTC's, for presets", () => {
    // 03:00 UTC on Dec 15 is still Dec 14 in New York.
    expect(presetRange("today", new Date("2026-12-15T03:00:00Z"))).toEqual({ from: "2026-12-14", to: "2026-12-14" });
    expect(presetRange("mtd", new Date("2026-12-01T03:00:00Z"))).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });
  it("handles Feb 29 when going back a year", () => {
    expect(previousYear({ from: "2024-02-01", to: "2024-02-29" })).toEqual({ from: "2023-02-01", to: "2023-02-28" });
    expect(previousYear({ from: "2026-11-15", to: "2026-12-14" })).toEqual({ from: "2025-11-15", to: "2025-12-14" });
  });
  it("does month math for calendars", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-03", -15)).toBe("2024-12");
    expect(daysInMonth("2024-02")).toBe(29);
    expect(daysInMonth("2026-02")).toBe(28);
    expect(addMonthsToDay("2026-01-31", 1)).toBe("2026-02-28");
    expect(weekday("2026-12-14")).toBe(1); // a Monday
  });
  it("reads typed dates", () => {
    const t = "2026-12-14";
    for (const s of ["2026-12-03", "12/3/2026", "12/03/26", "12/3", "Dec 3, 2026", "dec 3", "December 3rd 2026", "3 Dec 2026"]) expect(parseDayInput(s, t), s).toBe("2026-12-03");
    for (const s of ["", "soon", "13/40/2026", "Feb 30, 2026", "2026-02-30"]) expect(parseDayInput(s, t), s).toBeNull();
  });
  it("writes ranges the short way", () => {
    expect(fmtRange({ from: "2026-11-15", to: "2026-12-14" })).toBe("Nov 15 – Dec 14, 2026");
    expect(fmtRange({ from: "2025-12-28", to: "2026-01-03" })).toBe("Dec 28, 2025 – Jan 3, 2026");
    expect(fmtRange({ from: "2026-12-14", to: "2026-12-14" })).toBe("Dec 14, 2026");
  });
});
