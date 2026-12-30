import { describe, expect, it } from "vitest";
import { USED_UP, checkoutEnding, checkoutScreen, ckInfo, filledIn, typedCode } from "./checkout-screen";

// A real visit (2026-12-20, shopper's details changed): left at payment after the card was declined.
const ev: [number, string, Record<string, unknown>][] = [
  [0, "checkout_started", { codes: [], items: 1, shipping: 0, subtotal: 9.99, value: 9.99 }],
  [4600, "ck_field", { act: "change", id: "delivery_first_name", tag: "input", type: "text", value: "Ann" }],
  [11100, "ck_field", { act: "change", id: "delivery_address1", value: "Main Street" }],
  [11600, "ck_field", { act: "change", id: "delivery_city", value: "Radford" }],
  [11700, "checkout_address_info_submitted", { country: "US", province: "VA", items: 1, shipping: 0, value: 9.99 }],
  [12700, "checkout_shipping_info_submitted", { items: 1, shipping: 4.95, value: 14.94 }],
  [35200, "ck_field", { act: "change", id: "payment_basic", tag: "input", type: "radio", value: "apple_pay" }],
  [38000, "ck_click", { id: "summary_pay_button", tag: "button", type: "submit" }],
  [38001, "js_error", { msg: "Enter an email", src: "checkout_alert", target: "cart.buyerIdentity.email" }],
  [67400, "ck_field", { act: "change", id: "contact_email", type: "email", value: "a@example.com" }],
  [67401, "checkout_contact_info_submitted", { items: 1, shipping: 4.95, value: 14.94 }],
  [6332700, "ck_click", { id: "summary_pay_button", type: "submit" }],
  [6332701, "js_error", { msg: "Enter a card number", src: "checkout_alert", target: "cart.paymentLines[0].card.number" }],
  [6332702, "js_error", { msg: "Enter the CVV or security code on your card", src: "checkout_alert", target: "cart.paymentLines[0].card.verificationValue" }],
  [6624300, "js_error", { msg: "Your card was declined. Try again or use a different payment method.", src: "checkout_alert", target: "cart" }],
];
const items = ev.map(([t, type, p]) => ({ t, label: type, ck: ckInfo(type, p) ?? undefined }));

describe("checkout screen", () => {
  it("fills sections in as the shopper did", () => {
    const s = checkoutScreen(items, 13000);
    const by = Object.fromEntries(s.sections.map((x) => [x.id, x]));
    expect(by.delivery.state).toBe("done");
    expect(by.delivery.lines).toEqual(["Ann", "Main Street", "Radford", "VA, US"]);
    expect(by.shipping.state).toBe("done");
    expect(by.contact.state).toBe("todo");
    expect(s.total).toBe(14.94);
    expect(s.errors).toEqual([]);
  });
  it("shows Shopify's message on the section it is about, and clears it when that is fixed", () => {
    const s = checkoutScreen(items, 40000);
    expect(s.errors).toEqual(["Enter an email"]);
    expect(s.sections.find((x) => x.id === "contact")!.state).toBe("error");
    expect(s.sections.find((x) => x.id === "payment")!.lines).toEqual(["Apple Pay selected"]);
    const later = checkoutScreen(items, 68000);
    expect(later.errors).toEqual([]);
    expect(later.sections.find((x) => x.id === "contact")!.state).toBe("done");
  });
  it("keeps messages shown together, and a later one replaces them", () => {
    expect(checkoutScreen(items, 6332800).errors).toHaveLength(2);
    expect(checkoutScreen(items, Infinity).errors).toEqual(["Your card was declined. Try again or use a different payment method."]);
  });
  it("says how it ended", () => {
    const e = checkoutEnding(items)!;
    expect(e.tone).toBe("bad");
    expect(e.tag).toBe("Didn't buy · left at Payment");
    expect(e.title).toBe("Payment failed. They didn't buy the $14.94 order.");
    expect(e.lines[0]).toBe("Tried to pay 2 times over 1 h 50 min.");
  });
  it("a purchase ends as bought", () => {
    const bought = [
      { t: 0, label: "start", ck: ckInfo("checkout_started", { value: 43.93, items: 2 })! },
      { t: 1300, label: "apple", ck: ckInfo("ck_click", { id: "expressCheckout_apple_pay", type: "button" })! },
      { t: 15600, label: "done", ck: ckInfo("checkout_completed", { value: 43.93, codes: ["Custom Pack Free Shipping"] })! },
    ];
    const e = checkoutEnding(bought)!;
    expect(e.tone).toBe("good");
    expect(e.title).toBe("Bought $43.93 with Apple Pay");
    expect(e.lines[0]).toBe("16 seconds from opening checkout to paying.");
  });
  it("card fields never show a value", () => {
    expect(ckInfo("ck_field", { act: "change", id: "number", hidden: true })!.val).toBe("Card details typed (never recorded)");
  });
});

describe("discount code box", () => {
  const box = (value?: string) => ({ type: "ck_field", props: { act: "change", id: "summary_reductions", ...(value ? { value } : {}) } });
  const no = (msg: string, more = {}) => ({ type: "js_error", props: { src: "checkout_alert", target: "cart.discountCode", msg, ...more } });
  const step = (...codes: string[]) => ({ type: "checkout_shipping_info_submitted", props: { codes } });
  it("reads the code from the refusal", () => {
    expect(typedCode([box(), no("Enter a valid discount code or gift card", { code: "SAVE5" })], 0)).toMatchObject({ code: "SAVE5", result: "refused" });
    expect(typedCode([box(), no("SAVE50 discount code isn’t available to you right now")], 0)).toMatchObject({ code: "SAVE50", result: "refused" });
    expect(typedCode([box(), no("Enter a valid discount code or gift card")], 0)).toMatchObject({ code: "", result: "refused" });
    const used = typedCode([box(), no("This discount has reached its usage limit")], 0);
    expect(used).toMatchObject({ code: "", result: "refused" });
    expect(USED_UP.test(used!.msg)).toBe(true);
    // back on the store, the cart still holds the code that was refused last
    const cart = (...refused: string[]) => ({ type: "cart", props: { items: [], codes: refused, refused } });
    const spent = no("This discount has reached its usage limit");
    expect(typedCode([box(), spent, cart("RTN123")], 0)).toMatchObject({ code: "RTN123", result: "refused" });
    expect(typedCode([box(), spent, box(), cart("LATER1")], 0)).toMatchObject({ code: "" });
    expect(typedCode([box(), spent, cart("A11", "B22")], 0)).toMatchObject({ code: "" });
    expect(typedCode([cart("EARLIER"), box(), spent], 1)).toMatchObject({ code: "" });
  });
  it("reads an accepted code from the checkout, not an automatic discount or one that was there before", () => {
    expect(typedCode([step("HELLO5"), box(), step("HELLO5", "$7.99 Unlocked", "CU5T3PACK15X", "SHIPX")], 1)).toMatchObject({ code: "SHIPX", result: "accepted" });
    expect(typedCode([step("HELLO5"), box(), step("HELLO5", "Custom Pack Free Shipping")], 1)).toMatchObject({ code: "", result: null });
  });
  it("never takes the answer to a later try", () => {
    const ev = [box(), box(), no("x", { code: "TWO" })];
    expect(typedCode(ev, 0)).toMatchObject({ code: "", result: null });
    expect(typedCode(ev, 1)).toMatchObject({ code: "TWO" });
    expect(typedCode(ev, 2)).toBeNull();
  });
  it("names the refused code on the drawn checkout", () => {
    expect(ckInfo("js_error", no("Enter a valid discount code or gift card", { code: "SAVE5" }).props)!.err).toBe("“SAVE5”: Enter a valid discount code or gift card");
  });
});

describe("details filled in without typing", () => {
  const filled = (fields: Record<string, string>) => ({ type: "ck_field", props: { act: "filled", fields } });
  it("shows each once, and not what the shopper typed", () => {
    const ev = [filled({ contact_email: "a@example.com", delivery_city: "Radford", delivery_phone: "+15551234567" }), filled({ delivery_city: "Radford", delivery_zone: "VA" }),
      { type: "ck_field", props: { act: "change", id: "contact_email", value: "a@example.com" } }, { type: "ck_field", props: { act: "change", id: "delivery_phone", value: "(555) 123-4567" } }];
    expect(filledIn(ev, 0)).toEqual([{ sec: "delivery", field: "city", val: "Radford" }]);
    expect(filledIn(ev, 1)).toEqual([{ sec: "delivery", field: "state", val: "VA" }]);
    const s = checkoutScreen([{ t: 0, label: "", ck: { fills: filledIn(ev, 0) } }], 1);
    expect(s.sections.find((x) => x.id === "delivery")!.lines).toEqual(["Radford"]);
  });
});
