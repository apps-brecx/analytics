import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ prisma: {} }));
import { failingChecks, trackingDropped } from "./alerts";
import type { Check, CheckRun } from "./verify";

describe("trackingDropped", () => {
  it("flags a sharp drop against a usual hour", () => {
    // The theme switch: ~3,000 events an hour fell to about 200.
    expect(trackingDropped({ lastHour: 239, last20: 60, usual: 3000 })).toBe(true);
    expect(trackingDropped({ lastHour: 2400, last20: 700, usual: 3000 })).toBe(false);
  });
  it("flags 20 silent minutes even if the hour started well", () => {
    expect(trackingDropped({ lastHour: 1500, last20: 0, usual: 3000 })).toBe(true);
  });
  it("stays quiet at night when there is too little to judge", () => {
    expect(trackingDropped({ lastHour: 10, last20: 0, usual: 150 })).toBe(false);
  });
});

describe("failingChecks", () => {
  const c = (area: string, unit: Check["unit"], ours: number, theirs: number): Check => ({ area, label: "x", period: "", unit, ours, theirs, ok: false });
  const run = (checks: Check[]): CheckRun => ({ ranAt: new Date().toISOString(), note: null, checks, errors: {} });
  it("counts every sales difference", () => {
    expect(failingChecks(run([c("Shopify: sales channels", "int", 102, 101)]))).toHaveLength(1);
  });
  it("ignores an ad platform's late correction of a few impressions or cents", () => {
    expect(failingChecks(run([c("Meta account 1 by month", "int", 245098, 245099), c("Meta: 20 random ads", "money", 572.22, 571.95)]))).toHaveLength(0);
    expect(failingChecks(run([c("Meta: 20 random ads", "money", 600, 571.55)]))).toHaveLength(1);
  });
});
