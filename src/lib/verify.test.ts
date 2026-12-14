import { describe, expect, it } from "vitest";
import { matches } from "./verify";

describe("matches", () => {
  it("needs counts to be equal", () => {
    expect(matches("int", 4513, 4513)).toBe(true);
    expect(matches("int", 4527, 4513)).toBe(false);
  });
  it("lets money differ only by rounding", () => {
    expect(matches("money", 158810.53, 158810.53)).toBe(true);
    expect(matches("money", 158811.5, 158810.53)).toBe(true); // under a cent per thousand dollars
    expect(matches("money", 159637.28, 158810.53)).toBe(false);
    expect(matches("money", 0.02, 0)).toBe(false);
  });
  it("takes a wider allowance when asked", () => {
    expect(matches("money", 101, 100, 0.02)).toBe(true);
    expect(matches("money", 103, 100, 0.02)).toBe(false);
  });
});
