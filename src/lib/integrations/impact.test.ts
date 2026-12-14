import { describe, expect, it } from "vitest";
import { dailyTotals, mapAction, orderRefKeys } from "./impact";

const action = (o: Record<string, unknown>) => ({
  Id: "19816.6152.1093", CampaignId: "12345", MediaPartnerId: "4785823", MediaPartnerName: "Coupon Site", State: "APPROVED",
  Oid: "7801779978524", Amount: "40.00", Payout: "4.00", Currency: "USD", EventDate: "2026-12-10T03:30:00-05:00", LockingDate: "2027-01-15T00:00:00-05:00", ...o,
});

describe("mapAction", () => {
  it("reads partner, commission, order and dates", () => {
    const m = mapAction(action({}))!;
    expect(m).toMatchObject({ id: "impact:19816.6152.1093", partnerId: "4785823", partnerName: "Coupon Site", orderRef: "7801779978524", state: "APPROVED", amount: 40, payout: 4, campaignId: "12345" });
    expect(m.eventDate.toISOString()).toBe("2026-12-10T08:30:00.000Z");
  });
  it("skips an action with no id or date", () => {
    expect(mapAction(action({ Id: "" }))).toBeNull();
    expect(mapAction(action({ EventDate: null, CreationDate: null }))).toBeNull();
  });
});

describe("orderRefKeys", () => {
  it("tries the id and the order name with and without #", () => {
    expect(orderRefKeys("1540085109227")).toEqual(["1540085109227", "#1540085109227"]);
    expect(orderRefKeys("#1001")).toEqual(["#1001", "1001"]);
  });
});

describe("dailyTotals", () => {
  it("adds commissions per store day, program and partner, leaving out reversed ones", () => {
    const rows = [
      mapAction(action({ Id: "a", Payout: "4.00", Amount: "40" }))!,
      mapAction(action({ Id: "b", Payout: "2.50", Amount: "25" }))!,
      mapAction(action({ Id: "c", Payout: "9.99", State: "REVERSED" }))!,
      // 11:30 pm New York on Dec 10 is Dec 11 in UTC, but the store day is Dec 10.
      mapAction(action({ Id: "d", Payout: "1.00", Amount: "10", EventDate: "2026-12-11T04:30:00Z" }))!,
      mapAction(action({ Id: "e", Payout: "3.00", Amount: "30", MediaPartnerId: "7586001" }))!,
    ];
    const t = dailyTotals(rows, "IRabc");
    expect(t).toHaveLength(2);
    expect(t.find((x) => x.adsetId === "4785823")).toMatchObject({ platform: "impact", accountId: "IRabc", date: "2026-12-10", campaignId: "12345", spend: 7.5, platPurchases: 3, platValue: 75 });
    expect(t.find((x) => x.adsetId === "7586001")).toMatchObject({ spend: 3, platPurchases: 1 });
  });
});
