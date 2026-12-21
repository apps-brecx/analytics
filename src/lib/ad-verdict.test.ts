import { describe, expect, it } from "vitest";
import { verdict } from "./ad-verdict";

const ad = (spend: number, revenue: number, orders: number) => ({ spend, revenue, orders, ctrEarly: null, ctrLate: null });

describe("ad verdict", () => {
  it("never calls an ad with no credited sales a winner, even when every ad has none", () => {
    expect(verdict(ad(162, 0, 0), 0)).toEqual({ text: "No sales credited", tone: "bad" });
    expect(verdict(ad(85, 0, 0), 2.5).tone).toBe("bad");
  });
  it("needs a whole credited order to be a winner", () => {
    expect(verdict(ad(100, 900, 0.4), 2).text).toBe("Average");
    expect(verdict(ad(100, 900, 3), 2).text).toBe("Winner: scale");
  });
  it("keeps too early and losing", () => {
    expect(verdict(ad(20, 0, 0), 2).text).toBe("Too early");
    expect(verdict(ad(100, 50, 1), 2).text).toBe("Losing: cut or fix");
  });
});
