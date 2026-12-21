import { describe, expect, it } from "vitest";
import { adShare, groupCut, hourShares, type DayCut } from "./day-cut";
import { sameTimeOfDay, utcBounds } from "./tz";

describe("sameTimeOfDay", () => {
  // 2026-12-21 16:10 in New York (EST, UTC-5) = 21:10Z.
  const now = new Date("2026-12-21T21:10:00Z");
  it("cuts the comparison's last day at the same time of day when the dates run through today", () => {
    const c = sameTimeOfDay({ from: "2026-12-14", to: "2026-12-14" }, { from: "2026-12-21", to: "2026-12-21" }, now);
    expect(c).toEqual({ from: "2026-12-14", to: "2026-12-14", until: "2026-12-14T21:10:00.000Z" });
    expect(utcBounds(c)).toEqual({ gte: new Date("2026-12-14T05:00:00Z"), lt: new Date("2026-12-14T21:10:00Z") });
  });
  it("works for longer ranges and across the clock change", () => {
    const c = sameTimeOfDay({ from: "2025-11-01", to: "2025-11-02" }, { from: "2026-12-20", to: "2026-12-21" }, now);
    // Nov 2 2025 is the day clocks went back: midnight EDT = 04:00Z, plus 16 h 10 min.
    expect(c.until).toBe("2025-11-02T20:10:00.000Z");
  });
  it("leaves whole past days alone", () => {
    expect(sameTimeOfDay({ from: "2026-12-13", to: "2026-12-13" }, { from: "2026-12-20", to: "2026-12-20" }, now)).toEqual({ from: "2026-12-13", to: "2026-12-13" });
  });
});

describe("hour shares", () => {
  it("counts finished hours whole and the current hour by its minutes", () => {
    const w = hourShares((16 + 10 / 60) / 24);
    expect(w[15]).toBe(1);
    expect(w[16]).toBeCloseTo(1 / 6);
    expect(w[17]).toBe(0);
  });
  it("splits a platform's day by its own hourly spend", () => {
    const hours = Array(24).fill(0); hours[9] = 30; hours[20] = 70;
    expect(adShare(hours, 12 / 24)).toBeCloseTo(0.3);
    expect(adShare(Array(24).fill(0), 0.5)).toBeNull();
  });
});

describe("groupCut", () => {
  const cut: DayCut = { day: "2026-12-14", share: 0.5, ad: { meta: 0.25 } };
  it("adds the cut day's sums scaled by each row's share", async () => {
    const run = async (d: { gte: Date; lte: Date }) => d.gte.toISOString().startsWith("2026-12-14")
      ? [{ platform: "meta", _sum: { spend: 100 } }, { platform: "google", _sum: { spend: 40 } }]
      : [{ platform: "meta", _sum: { spend: 1000 } }];
    const rows = await groupCut({ from: "2026-12-08", to: "2026-12-14", until: "x" }, cut, run, (x) => x.platform, (x, c) => c.ad[x.platform] ?? c.share);
    expect(rows.find((x) => x.platform === "meta")!._sum.spend).toBe(1025);
    expect(rows.find((x) => x.platform === "google")!._sum.spend).toBe(20);
  });
});
