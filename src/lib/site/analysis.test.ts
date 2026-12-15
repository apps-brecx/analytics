import { describe, expect, it } from "vitest";
import { RecordingDigest, maskText, safePath } from "./recording-digest";
import { costOf } from "./analysis";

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
  });
});
