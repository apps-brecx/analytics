import { describe, expect, it } from "vitest";
import { dailyAmounts } from "./shopify-spend";

describe("dailyAmounts", () => {
  it("keeps paid days rounded to cents and drops empty ones", () => {
    const m = dailyAmounts([
      { day: "2026-12-08", engagements_ad_spend: "22.818" },
      { day: "2026-12-10", engagements_ad_spend: "0" },
      { day: "2026-12-11", engagements_ad_spend: null },
      { day: "2026-12-16T00:00:00", engagements_ad_spend: "99.179" },
    ], "engagements_ad_spend");
    expect([...m]).toEqual([["2026-12-08", 22.82], ["2026-12-16", 99.18]]);
  });
});
