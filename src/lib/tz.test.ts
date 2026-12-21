import { describe, expect, it } from "vitest";
import { addDayKey, dayKey, daysBetween, previousPeriod, startOfDayUtc, utcBounds } from "./tz";

describe("tz", () => {
  it("cuts days at New York midnight", () => {
    expect(startOfDayUtc("2026-12-09").toISOString()).toBe("2026-12-09T05:00:00.000Z");
    expect(startOfDayUtc("2026-07-01").toISOString()).toBe("2026-07-01T04:00:00.000Z");
    expect(dayKey(new Date("2026-12-09T04:59:00Z"))).toBe("2026-12-08");
  });
  it("does day math", () => {
    expect(addDayKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-01", "2026-12-30")).toBe(30);
    // previous period keeps the weekdays: whole weeks back, never overlapping
    expect(previousPeriod({ from: "2026-12-18", to: "2026-12-21" })).toEqual({ from: "2026-12-11", to: "2026-12-14" }); // Fri-Mon -> last Fri-Mon
    expect(previousPeriod({ from: "2026-12-21", to: "2026-12-21" })).toEqual({ from: "2026-12-14", to: "2026-12-14" }); // a Monday -> last Monday
    expect(previousPeriod({ from: "2026-12-15", to: "2026-12-21" })).toEqual({ from: "2026-12-08", to: "2026-12-14" }); // 7 days -> week before
    expect(previousPeriod({ from: "2026-12-12", to: "2026-12-21" })).toEqual({ from: "2026-11-28", to: "2026-12-07" }); // 10 days -> 2 weeks back
    expect(previousPeriod({ from: "2026-12-01", to: "2026-12-30" })).toEqual({ from: "2026-10-27", to: "2026-11-25" }); // 30 days -> 5 weeks back
    const b = utcBounds({ from: "2026-12-09", to: "2026-12-09" });
    expect(b.lt.getTime() - b.gte.getTime()).toBe(86_400_000);
  });
});
