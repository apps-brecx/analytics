import { describe, expect, it } from "vitest";
import { diff } from "./segments";
import { metaPayload, metaPurchaseEvent } from "./meta";
import { audienceBody, dmErrorText, purchaseBody } from "./google";

const h = (c: string) => c.repeat(64);
const creds = { clientId: "", clientSecret: "", refreshToken: "r", developerToken: "", customerIds: ["8167140842"], loginCustomerId: "" };

describe("ad signals", () => {
  it("sends only the change", () => {
    expect(diff([h("a"), h("b")], [h("b"), h("c")])).toEqual({ add: [h("c")], remove: [h("a")] });
  });
  it("builds Meta's customer list payload", () => {
    expect(JSON.parse(metaPayload([h("a")]))).toEqual({ schema: "EMAIL_SHA256", data: [[h("a")]] });
  });
  it("builds a Meta purchase with a stable event id and no raw personal data", () => {
    const e = metaPurchaseEvent({ orderId: "42", at: new Date("2026-12-14T12:00:00Z"), value: 19.999, emailHash: h("e"), visitorHash: h("v"), fbc: "fb.1.1.x", ua: "UA", ip: null, url: "https://syruvia.com/" });
    expect(e.event_id).toBe("sa_order_42");
    expect(e.event_time).toBe(1797249600);
    expect(e.custom_data).toEqual({ currency: "USD", value: 20, order_id: "42" });
    expect(e.user_data.em).toEqual([h("e")]);
    expect(JSON.stringify(e)).not.toMatch(/@/);
  });
  it("builds Data Manager bodies", () => {
    const a = audienceBody(creds, "8167140842", "99", [h("a")], "ingest");
    expect(a.destinations[0]).toEqual({ operatingAccount: { accountType: "GOOGLE_ADS", accountId: "8167140842" }, productDestinationId: "99" });
    expect(a.audienceMembers[0]).toEqual({ userData: { userIdentifiers: [{ emailAddress: h("a") }] } });
    expect(a.termsOfService).toBeDefined();
    expect(audienceBody(creds, "8167140842", "99", [h("a")], "remove").termsOfService).toBeUndefined();
    const p = purchaseBody({ ...creds, loginCustomerId: "3646831456" }, "8167140842", "123", [{ transactionId: "42", at: new Date("2026-12-14T12:00:00Z"), value: 10, emailHash: null, gclid: "g" }]);
    expect(p.destinations[0].loginAccount).toEqual({ accountType: "GOOGLE_ADS", accountId: "3646831456" });
    expect(p.events[0]).toMatchObject({ transactionId: "42", conversionValue: 10, currency: "USD", adIdentifiers: { gclid: "g" } });
    expect(p.events[0]).not.toHaveProperty("userData");
  });
});

describe("dmErrorText", () => {
  it("keeps Google's reasons and fields, not just 'invalid argument'", () => {
    const t = dmErrorText({ message: "Request contains an invalid argument.", details: [
      { reason: "INVALID_ARGUMENT" },
      { fieldViolations: [{ field: "displayName", description: "must be unique" }] },
      { errors: [{ errorCode: { userListError: "CUSTOMER_NOT_ALLOWLISTED" }, message: "Not allowed" }] },
    ] });
    expect(t).toContain("displayName: must be unique");
    expect(t).toContain("CUSTOMER_NOT_ALLOWLISTED: Not allowed");
  });
});
