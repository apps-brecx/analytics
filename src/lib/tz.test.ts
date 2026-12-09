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
    expect(previousPeriod({ from: "2026-12-01", to: "2026-12-30" })).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    const b = utcBounds({ from: "2026-12-09", to: "2026-12-09" });
    expect(b.lt.getTime() - b.gte.getTime()).toBe(86_400_000);
  });
});
