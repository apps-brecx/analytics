import { describe, expect, it } from "vitest";
import { claimCell, type PlatformClaim } from "./attribution-report";

const claims: Record<string, PlatformClaim> = {
  meta_paid: { value: 1200.5, purchases: 40, viewValue: 300 },
  email: { value: 0, purchases: 0, viewValue: null },
};

describe("platform reports cell", () => {
  it("shows the platform's own number when it sent rows, even a real zero", () => {
    expect(claimCell("meta_paid", claims, {})).toEqual({ kind: "value", value: 1200.5, purchases: 40, viewValue: 300, platform: "Meta" });
    expect(claimCell("email", claims, {})).toMatchObject({ kind: "value", value: 0, platform: "Klaviyo" });
  });
  it("never shows a zero for a platform that sent nothing", () => {
    expect(claimCell("google_paid", claims, {})).toEqual({ kind: "missing", state: "off", platform: "Google Ads" });
    expect(claimCell("tiktok_paid", claims, { tiktok: "connected" })).toEqual({ kind: "missing", state: "connected", platform: "TikTok" });
    expect(claimCell("sms", claims, { klaviyo: "problem" })).toEqual({ kind: "missing", state: "problem", platform: "Klaviyo" });
  });
  it("has nothing to show for channels no platform reports on", () => {
    for (const ch of ["direct", "organic_search", "referral", "snapchat_paid"]) expect(claimCell(ch, claims, {})).toEqual({ kind: "none" });
  });
});
