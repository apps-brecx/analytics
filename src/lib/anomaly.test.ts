import { describe, expect, it } from "vitest";
import { contributions, rateZ, robustZ } from "./anomaly";

describe("robustZ", () => {
  const hist = [100, 104, 98, 101, 97, 103, 99, 102, 100, 96];
  it("is near zero for a normal day", () => expect(Math.abs(robustZ(101, hist).z)).toBeLessThan(1));
  it("flags a big drop", () => expect(robustZ(60, hist).z).toBeLessThan(-3));
  it("ignores one outlier in history", () => expect(robustZ(100, [...hist, 1000]).expected).toBe(100));
  it("needs a week of history", () => expect(robustZ(5, [1, 2]).z).toBe(0));
  it("does not explode on a flat history", () => expect(Math.abs(robustZ(102, Array(14).fill(100)).z)).toBeLessThan(1));
});

describe("rateZ", () => {
  it("is zero at the baseline", () => expect(rateZ(50, 1000, 0.05)).toBeCloseTo(0));
  it("is strongly negative for a halved rate on volume", () => expect(rateZ(25, 1000, 0.05)).toBeLessThan(-3));
});

describe("contributions", () => {
  it("finds the segment behind a drop", () => {
    const c = contributions({ mobile: 40, desktop: 50 }, { mobile: 80, desktop: 52 });
    expect(c[0].key).toBe("mobile");
    expect(c[0].share).toBeCloseTo(40 / 42);
  });
});
