import { describe, expect, it } from "vitest";
import { pointLabel } from "./days";

describe("pointLabel", () => {
  it("names hours of the day", () => {
    expect(pointLabel("00", "hour")).toBe("12am");
    expect(pointLabel("09", "hour")).toBe("9am");
    expect(pointLabel("12", "hour")).toBe("12pm");
    expect(pointLabel("23", "hour")).toBe("11pm");
    expect(pointLabel("15", "hour", true)).toBe("3pm to 4pm");
    expect(pointLabel("23", "hour", true)).toBe("11pm to 12am");
  });
  it("names days", () => {
    expect(pointLabel("2026-12-16")).toBe("Dec 16");
    expect(pointLabel("2026-12-16", "day", true)).toBe("Dec 16, 2026");
  });
});
