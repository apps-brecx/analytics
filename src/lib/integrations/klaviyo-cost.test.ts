import { describe, expect, it } from "vitest";
import { planPrice } from "./klaviyo-cost";

const u = (profiles: number | null, sends: number | null, sms: number | null) => [
  { id: "active_profiles", attributes: { usage_max: profiles, period_start: null, period_end: null } },
  { id: "email_sends", attributes: { usage_max: sends, period_start: null, period_end: null } },
  { id: "sms_credits", attributes: { usage_max: sms, period_start: null, period_end: null } },
];

describe("planPrice", () => {
  it("prices the Email plan from its profile cap (Syruvia's plan on 2026-12-21)", () => {
    expect(planPrice(u(35000, 350000, 5))).toEqual({ monthly: 550, profiles: 35000 });
  });
  it("picks up an auto-upgrade", () => {
    expect(planPrice(u(40000, 400000, 5))?.monthly).toBe(600);
  });
  it("gives no number for a plan it can't price", () => {
    expect(planPrice(u(37000, 370000, 5))).toBeNull();      // not a published tier
    expect(planPrice(u(35000, 350000, 150))).toBeNull();    // SMS / Marketing plan
    expect(planPrice(u(35000, 500000, 5))).toBeNull();      // custom send cap
    expect(planPrice(u(null, null, null))).toBeNull();
  });
});
