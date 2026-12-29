import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recordedAt, replayLink, scenarioAt, sceneOf, storePath, type Scenario } from "./scenario";

const T = 1_790_000_000_000;
const ev = (s: number, type: string, props: unknown = {}, url = "https://syruvia.com/products/vanilla?variant=5&gclid=abc&_kx=me&utm_source=fb") => ({ ts: new Date(T + s * 1000), type, url, path: null, props });
const unpack = (link: string) => JSON.parse(Buffer.from(link.split("#sa_replay=")[1], "base64url").toString("utf8"));
const at = (s: number, kind = "click", label = "x", checkout = false) => ({ t: T + s * 1000, kind, label, checkout });

describe("replaying a step", () => {
  const scene = sceneOf([
    ev(0, "page_view"), ev(5, "click", { sel: "body>a", y: 700 }), ev(6, "add_to_cart"),
    ev(6.5, "cart", { items: [{ v: 5522306213, q: 2, p: { _item_1: "Vanilla" } }, { v: "bad", q: 1 }, { v: 5522306214, q: 0 }], codes: ["HOLIDAY"] }),
    ev(20, "page_view", {}, "https://syruvia.com/cart"), ev(30, "discount_tried", { code: "LATER" }),
    ev(40, "ck_page", {}, "https://syruvia.com/checkouts/cn/abc/information"),
  ]);
  it("uses the cart as it was before the step, not after it", () => {
    expect(scenarioAt(scene, at(5), null, null)).toMatchObject({ cart: "unknown", items: [], click: { sel: "body>a", y: 700 } });
    const later = scenarioAt(scene, at(20, "page"), null, null);
    expect(later).toMatchObject({ path: "/cart", cart: "saved", codes: ["HOLIDAY"], items: [{ v: "5522306213", q: 2, p: { _item_1: "Vanilla" } }] });
    expect(scenarioAt(scene, at(35, "other"), null, null).codes).toEqual(["LATER"]);
  });
  it("applies a code entered at checkout to the steps after it", () => {
    const ck = sceneOf([ev(0, "page_view"), ev(1, "cart", { items: [{ v: 5522306213, q: 1 }], codes: [] }),
      ev(5, "ck_field", { act: "change", id: "ReductionsInput0" }), ev(6, "js_error", { src: "checkout_alert", target: "cart.discountCode", msg: "SAVE50 discount code isn't valid" })]);
    expect(scenarioAt(ck, at(5, "checkout", "x", true), null, null).codes).toEqual([]);
    expect(scenarioAt(ck, at(9, "checkout", "x", true), null, null)).toMatchObject({ path: "/checkout", codes: ["SAVE50"] });
  });
  it("points at the click that led to a step, and reads the video when no cart was saved", () => {
    const s = scenarioAt(scene, at(6, "cart"), { w: 390, h: 844, y: 512.4 }, [{ v: "5522306213", q: 1 }]);
    expect(s).toMatchObject({ cart: "video", w: 390, h: 844, y: 512, click: { sel: "body>a" } });
  });
  it("never carries the shopper's ad click or Klaviyo mark, and never leaves the store", () => {
    expect(storePath("https://syruvia.com/products/a?variant=5&gclid=1&_kx=2&fbclid=3&utm_source=fb")).toBe("/products/a?variant=5&utm_source=fb");
    expect(storePath("https://syruvia.com//evil.com/x")).toBe("/evil.com/x");
    expect(storePath("https://syruvia.com/checkouts/cn/abc")).toBe("/checkout");
  });
  it("packs everything after the #, in any language", () => {
    const s: Scenario = scenarioAt(scene, at(41, "checkout", "Checkout: entered “café” ☕", true), null, null);
    const link = replayLink(s);
    expect(link).toMatch(/^https:\/\/syruvia\.com\/cart#sa_replay=[\w-]+$/);
    expect(unpack(link)).toMatchObject({ v: 1, path: "/checkout", label: "Checkout: entered “café” ☕", items: [{ v: "5522306213", q: 2 }] });
  });
});

describe("reading the recorded page", () => {
  const line = (id: number, v: string, q: string) => ({ id, type: 2, tagName: "span", attributes: {}, childNodes: [
    { id: id + 1, type: 2, tagName: "button", attributes: { "data-sv-key": `${v}:hash` }, childNodes: [] },
    { id: id + 2, type: 2, tagName: "output", attributes: {}, childNodes: [{ id: id + 3, type: 3, textContent: q }] },
  ] });
  const events = [
    { type: 4, timestamp: 1, data: { href: "https://syruvia.com/", width: 390, height: 800 } },
    { type: 2, timestamp: 2, data: { initialOffset: { top: 0, left: 0 }, node: { id: 1, type: 0, childNodes: [{ id: 2, type: 2, tagName: "div", attributes: { id: "sv27-cart-body" }, childNodes: [line(10, "55223062135068", "1")] }] } } },
    { type: 3, timestamp: 10, data: { source: 3, id: 1, x: 0, y: 640 } },
    { type: 3, timestamp: 11, data: { source: 3, id: 2, x: 0, y: 99 } },
    { type: 3, timestamp: 20, data: { source: 0, texts: [{ id: 13, value: "3" }], attributes: [], removes: [], adds: [] } },
    // the second line arrives child first
    { type: 3, timestamp: 30, data: { source: 0, texts: [], attributes: [], removes: [{ parentId: 2, id: 10 }], adds: [
      { parentId: 32, nextId: null, node: { id: 33, type: 3, textContent: "2" } }, { parentId: 30, nextId: null, node: { id: 32, type: 2, tagName: "output", attributes: {}, childNodes: [] } },
      { parentId: 30, nextId: 32, node: { id: 31, type: 2, tagName: "button", attributes: { "data-sv-key": "55223062135069:h" }, childNodes: [] } }, { parentId: 2, nextId: null, node: { id: 30, type: 2, tagName: "span", attributes: {}, childNodes: [] } },
    ] } },
    { type: 3, timestamp: 40, data: { source: 0, texts: [], attributes: [], adds: [], removes: [{ parentId: 2, id: 30 }] } },
  ];
  it("follows the cart, the scroll and the screen through the recording", () => {
    expect(recordedAt(events, 5)).toEqual({ spot: { w: 390, h: 800, y: 0 }, items: [{ v: "55223062135068", q: 1 }] });
    expect(recordedAt(events, 25)).toEqual({ spot: { w: 390, h: 800, y: 640 }, items: [{ v: "55223062135068", q: 3 }] });
    expect(recordedAt(events, 35)?.items).toEqual([{ v: "55223062135069", q: 2 }]);
    expect(recordedAt(events, 45)?.items).toEqual([]);
    expect(recordedAt(events, 2)).toBeNull();
  });
});

describe("the incognito helper", () => {
  it("is offered for download exactly as it is in the repository", () => {
    const zip = readFileSync("public/app/syruvia-replay-helper.zip");
    // stored without compression, so the files can be compared as they are
    for (const f of ["manifest.json", "page.js", "background.js"]) expect(zip.includes(readFileSync(`helper/replay-in-incognito/${f}`)), f).toBe(true);
  });
});
