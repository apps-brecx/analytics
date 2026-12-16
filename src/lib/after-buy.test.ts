import { describe, expect, it } from "vitest";
import { summarize } from "./after-buy";

const at = new Date("2026-12-10T15:00:00Z");
const row = (o: Partial<Parameters<typeof summarize>[0][number]>) => ({
  orderId: "1", orderName: "#1", at, total: 20, items: null, customerId: null, who: null, backAt: null, visits: 0, recVisits: 0, recorded: null,
  stayed: false, channels: [], products: false, cart: false, account: false, track: false, again: false, ...o,
});

describe("after they buy summary", () => {
  it("counts buyers, returns, timing buckets and what they did", () => {
    const s = summarize([
      row({ orderId: "a" }),
      row({ orderId: "b", backAt: new Date(at.getTime() + 5 * 60_000), stayed: true, visits: 1, recVisits: 1, recorded: "s1", products: true }),
      row({ orderId: "c", backAt: new Date(at.getTime() + 30 * 3_600_000), visits: 2, channels: ["email"], track: true, again: true }),
      row({ orderId: "d", backAt: new Date(at.getTime() + 5 * 86_400_000), visits: 1, channels: ["meta_paid"], cart: true }),
    ], new Map([["stayed", 1], ["email", 2], ["meta_paid", 1]]));
    expect(s.buyers).toBe(4);
    expect(s.cameBack).toBe(3);
    expect(s.boughtAgain).toBe(1);
    expect(s.visits).toBe(4);
    expect(s.recordedVisits).toBe(1);
    expect(s.when).toEqual({ stayed: 1, sameDay: 0, nextDay: 1, twoThree: 0, later: 1 });
    expect(s.did).toEqual({ products: 1, cart: 1, account: 0, track: 1, again: 1 });
    expect(s.medianHours).toBe(30);
    expect(s.rows.map((r) => r.orderId)).toEqual(["d", "c", "b"]); // newest return first
    expect(s.how[0]).toEqual({ channel: "email", visits: 2 });
  });
});
