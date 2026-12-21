import { describe, expect, it } from "vitest";
import { niceTicks } from "./nice-ticks";

describe("niceTicks", () => {
  it("uses round steps", () => {
    expect(niceTicks(0, 340)).toEqual([0, 100, 200, 300, 400]);
    expect(niceTicks(0, 12)).toEqual([0, 5, 10, 15]);
    expect(niceTicks(0, 0.2)).toEqual([0, 0.05, 0.1, 0.15, 0.2]);
  });
  it("covers negatives and flat data", () => {
    expect(niceTicks(-269, 120)).toEqual([-300, -200, -100, 0, 100, 200]);
    expect(niceTicks(0, 0)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});
