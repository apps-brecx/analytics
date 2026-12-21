import { describe, expect, it } from "vitest";
import { RecordingDigest, maskText, safePath } from "./recording-digest";
import { checkoutStory, costOf, pixelLine } from "./analysis";

const T0 = 1_700_000_000_000;
// A tiny product page as rrweb would record it.
const el = (id: number, tagName: string, attributes: Record<string, string>, childNodes: unknown[] = []) => ({ type: 2, id, tagName, attributes, childNodes });
const tx = (id: number, textContent: string) => ({ type: 3, id, textContent });
const snapshot = {
  type: 0, id: 1, childNodes: [el(2, "html", {}, [
    el(3, "head", {}, [el(4, "title", {}, [tx(5, "Vanilla Syrup | Syruvia")])]),
    el(6, "body", {}, [
      el(7, "h1", {}, [tx(8, "Sugar Free Vanilla Syrup")]),
      el(9, "p", { class: "price" }, [tx(10, "$14.99")]),
      el(11, "button", { id: "atc" }, [tx(12, "Add to cart")]),
      el(13, "a", { href: "/cart?token=abc", class: "cart-link" }, [tx(14, "Cart "), el(15, "span", { class: "cart-count" }, [tx(16, "0")])]),
      el(17, "input", { type: "search", name: "q", placeholder: "Search" }),
      el(18, "div", { class: "cart-drawer" }, [tx(19, "Item added to your cart")]),
    ]),
  ])],
};
const events = [
  { type: 4, timestamp: T0, data: { href: "https://syruvia.com/products/vanilla?_kx=secret&utm_source=meta", width: 390, height: 844 } },
  { type: 2, timestamp: T0 + 10, data: { node: snapshot, initialOffset: { top: 0, left: 0 } } },
  { type: 3, timestamp: T0 + 2000, data: { source: 3, id: 1, x: 0, y: 1700 } },
  { type: 3, timestamp: T0 + 3000, data: { source: 2, type: 2, id: 12 } },
  { type: 3, timestamp: T0 + 3400, data: { source: 2, type: 2, id: 12 } },
  { type: 3, timestamp: T0 + 3800, data: { source: 2, type: 2, id: 11 } },
  { type: 3, timestamp: T0 + 30_000, data: { source: 5, id: 17, text: "caramel" } },
  { type: 3, timestamp: T0 + 31_000, data: { source: 0, texts: [], attributes: [], removes: [{ parentId: 15, id: 16 }], adds: [{ parentId: 15, node: tx(20, "1") }] } },
  { type: 3, timestamp: T0 + 31_500, data: { source: 0, texts: [], removes: [], adds: [{ parentId: 6, node: el(21, "div", { class: "klaviyo-form popup" }) }, { parentId: 21, node: el(22, "p", {}, [tx(23, "Get 10% off, email me at jo@example.com")]) }], attributes: [] } },
];

describe("recording digest", () => {
  const d = new RecordingDigest(T0 - 5000);
  d.add(events);
  const text = d.text();
  it("describes the page from its snapshot", () => {
    expect(text).toContain("Page 1 at 0:05: /products/vanilla?utm_source=meta");
    expect(text).toContain("Title: Vanilla Syrup | Syruvia");
    expect(text).toContain("Prices shown: $14.99");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("Item added to your cart"); // inside a drawer that is hidden at load
  });
  it("merges repeated clicks on the same button and names it by its words", () => {
    expect(text).toContain("Clicked button “Add to cart” 3 times in 1s (repeated clicking");
  });
  it("notes search text, cart count, popups, scrolling and pauses", () => {
    expect(text).toContain("Typed in search: “caramel”");
    expect(text).toContain("Cart count changed to 1");
    expect(text).toMatch(/A sign-up popup appeared: “Get 10% off, email me at \*\*@\*{7}\.\*{3}”/);
    expect(text).toContain("went down about 2.0 screens");
    expect(text).toMatch(/No movement for 26s/);
  });
});

describe("masking and paths", () => {
  it("stars out emails and long numbers", () => {
    expect(maskText("call 555 123 4567 or a@b.co")).toBe("call *** *** **** or *@*.**");
  });
  it("keeps only safe query parts", () => {
    expect(safePath("/products/x?variant=123&email=a@b.co&utm_campaign=bf")).toBe("/products/x?variant=123&utm_campaign=bf");
  });
});

describe("cost", () => {
  it("prices Opus 5.5 and doubles it in fast mode", () => {
    const u = { input_tokens: 20_000, output_tokens: 5_000 };
    expect(costOf("claude-opus-5-5", "standard", u)).toBeCloseTo(0.18, 5);
    expect(costOf("claude-opus-5-5", "fast", u)).toBeCloseTo(0.36, 5);
    expect(costOf("claude-opus-5-6", "standard", u)).toBeCloseTo(0.18, 5);
  });
});

describe("checkout account", () => {
  // Shaped like a real visit: pack built, checkout opened, signed in, back on the store 2 s after the reload.
  const t0 = Date.parse("2026-12-16T19:02:57Z");
  const ev = (s: number, type: string, path: string, props: Record<string, unknown> | null = null) => ({ ts: new Date(t0 + s * 1000), type, path, props });
  const co = { items: 4, token: "tok", value: 22.53, shipping: 0, subtotal: 22.53 };
  const events = [
    ev(117, "discount_tried", "/products/choose-bundle-3-pack", { code: "CU5T3PACK15ASRVYA" }),
    ev(146, "checkout_started", "/checkouts/cn/x/en-us", co),
    ev(252, "checkout_started", "/checkouts/cn/x/en-us", co),
    ev(254, "identify", "/products/choose-bundle-3-pack", { form: "login", customerId: "1" }),
    ev(254, "page_view", "/products/choose-bundle-3-pack", { title: "Mix any 3" }),
    ev(290, "page_view", "/collections/all-syrups", null),
    ev(321, "page_view", "/products/blue-raspberry-syrup", null),
  ];
  it("says what happened in checkout and after", () => {
    const text = checkoutStory(events, t0, null)!;
    expect(text).toContain("total $22.53 before tax");
    expect(text).toContain("shipping free");
    expect(text).toContain("never finished the first checkout step");
    expect(text).toContain("loaded 2 times");
    expect(text).toContain("signed in to their customer account at 4:14, right as they left checkout");
    expect(text).toContain("2 seconds later");
    expect(text).toContain("never went back to checkout");
  });
  it("names automatic pack codes and sign-ins in the step list", () => {
    expect(pixelLine(events[0], t0)).toContain("applied its own pack discount code automatically");
    expect(pixelLine(events[3], t0)).toContain("Signed in to their customer account");
    expect(pixelLine(ev(1, "discount_tried", "/", { code: "SAVE10", ok: false }), t0)).toContain("SAVE10 was applied to the cart (typed in, from a link, or by an app) and was rejected");
  });
});

describe("checkout moves (new checkout pixel)", () => {
  const t0 = Date.parse("2026-12-16T19:00:00Z");
  const ev = (s: number, type: string, props: Record<string, unknown> | null = null, path = "/checkouts/cn/x/en-us") => ({ ts: new Date(t0 + s * 1000), type, path, props });
  const events = [
    ev(10, "checkout_started", { items: 3, value: 22.53, shipping: 0, subtotal: 22.53, codes: ["CU5T3PACK15ASRVYA"], off: 4 }),
    ev(11, "ck_page"),
    ev(20, "ck_field", { name: "email", act: "change", value: "pat@example.com" }),
    ev(30, "ck_field", { name: "reductions", act: "change", value: "SAVE20" }),
    ev(31, "ck_page"),
    ev(32, "checkout_contact_info_submitted", { codes: ["CU5T3PACK15ASRVYA"] }),
    ev(40, "ck_field", { name: "number", act: "change", hidden: true }),
    ev(50, "page_view", null, "/products/choose-bundle-3-pack"),
  ];
  it("tells typed codes, rejection and reloads without personal details", () => {
    const text = checkoutStory(events, t0, null)!;
    expect(text).toContain("loaded 2 times");
    expect(text).toContain("typed the discount code “SAVE20”");
    expect(text).toContain("most likely rejected");
    expect(text).toContain("discounts CU5T3PACK15ASRVYA ($4.00 off)");
    expect(text).not.toContain("pat@example.com");
  });
  it("step lines hide personal values", () => {
    expect(pixelLine(events[2], t0)).toBe("0:20 Checkout: filled in their email");
    expect(pixelLine(events[3], t0)).toContain("typed discount code “SAVE20”");
    expect(pixelLine(events[6], t0)).toContain("value never recorded");
  });
});
