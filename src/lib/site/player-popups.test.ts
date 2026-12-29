import { describe, expect, it } from "vitest";
import { popupLabel, popupMoments, readPopups } from "./player-popups";
import { RecordingDigest, type RrEvent } from "./recording-digest";

// The order and shape of these events is what the store's live Klaviyo popup produced on 2026-12-29.
const el = (id: number, tagName: string, attributes: Record<string, unknown> = {}, childNodes: unknown[] = []) => ({ type: 2, id, tagName, attributes, childNodes });
const tx = (id: number, textContent: string) => ({ type: 3, id, textContent });
const mut = (timestamp: number, d: Record<string, unknown>) => ({ type: 3, timestamp, data: { source: 0, texts: [], removes: [], adds: [], attributes: [], ...d } });
const page = (t: number, kids: unknown[] = []) => [
  { type: 4, timestamp: t, data: { href: "https://syruvia.com/", width: 390, height: 844 } },
  { type: 2, timestamp: t, data: { node: { type: 0, id: 1, childNodes: [el(2, "html", {}, [el(3, "body", {}, [el(4, "h1", {}, [tx(5, "Holiday Specials")]), ...kids])])] } } }];
const form = (id: number, title: string) => [
  { parentId: 13, node: el(id, "form", { "data-testid": "klaviyo-form-UmeUGt", class: "needsclick klaviyo-form klaviyo-form-version-cid_1" }) },
  { parentId: id, node: el(id + 1, "h1") }, { parentId: id + 1, node: el(id + 2, "strong") }, { parentId: id + 2, node: tx(id + 3, title) },
  { parentId: id, node: el(id + 4, "button") }, { parentId: id + 4, node: tx(id + 5, "Continue") }];
const opens = (t: number) => [
  mut(t, { adds: [{ parentId: 3, node: el(10, "div") }, { parentId: 10, node: el(11, "div", { role: "dialog", "aria-label": "Get 15% off", style: "display: none; z-index: 90000;" }) }] }),
  mut(t + 27, { attributes: [{ id: 11, attributes: { style: { display: "flex" } } }], adds: [{ parentId: 11, node: el(12, "div", { "data-testid": "POPUP" }) }, { parentId: 12, node: el(13, "div") }, ...form(20, "You've received a 15% gift!")] })];
const step = (t: number) => mut(t, { removes: [{ parentId: 13, id: 20 }], adds: form(30, "email please,") });
const closes = (t: number) => [
  mut(t, { attributes: [{ id: 11, attributes: { style: { "animation-name": "klaviyo-fadeout" } } }] }),
  mut(t + 1500, { attributes: [{ id: 11, attributes: { "data-kl-scroll-locking-modal": null, style: { display: "none", "animation-name": "klaviyo-fadein" } } }] })];
const brief = (ev: unknown[]) => popupMoments(ev as never).map((p) => [p.t, p.what, p.text]);

describe("popupMoments", () => {
  it("finds a popup opening, its next step and the close", () => {
    expect(brief([...page(0), ...opens(5300), step(6630), ...closes(8640)])).toEqual([
      [5327, "open", "You've received a 15% gift!"], [6630, "step", "email please,"], [8640, "close", "email please,"]]);
  });
  it("sees it opened again from the small tab, and closed by removal", () => {
    const again = mut(12000, { attributes: [{ id: 11, attributes: { style: { display: "flex" } } }] });
    expect(brief([...page(0), ...opens(5300), ...closes(8640), again, mut(15000, { removes: [{ parentId: 3, id: 10 }] })]).map((x) => x.slice(0, 2)))
      .toEqual([[5327, "open"], [8640, "close"], [12000, "open"], [15000, "close"]]);
  });
  it("starts over on a new page, which can begin with a popup already open", () => {
    const kid = el(40, "div", { role: "dialog", "aria-label": "Get 15% off", style: "display: flex" }, [el(41, "form", { class: "klaviyo-form" }, [el(42, "h2", {}, [tx(43, "Hello")])])]);
    expect(brief([...page(0), ...opens(1000), ...page(20000, [kid])])).toEqual([[1027, "open", "You've received a 15% gift!"], [20000, "open", "Hello"]]);
  });
  it("says what they pressed, and how the popup was closed", () => {
    const at = (t: number, type: number, id: number, x = 50, y = 60) => ({ type: 3, timestamp: t, data: { source: 2, type, id, x, y } });
    const x = mut(5400, { adds: [{ parentId: 13, node: el(70, "button", { class: "klaviyo-close-form" }, [el(71, "svg")]) }] });
    const r = readPopups([...page(0), at(900, 2, 4), ...opens(5300), x, at(6500, 7, 25), at(6580, 9, 25), at(6590, 2, 25), at(8600, 2, 71), ...closes(8640)] as never);
    expect(r.presses.map((p) => [p.t, p.touch, p.popup])).toEqual([[900, false, null], [6500, true, "Continue"], [8600, false, "X"]]);
    expect(popupLabel(r.moments.at(-1)!)).toBe("Klaviyo popup closed with the X");
    const none = popupMoments([...page(0), ...opens(5300), ...closes(8640)] as never).at(-1)!;
    expect(popupLabel(none)).toBe("Klaviyo popup closed, nothing pressed");
  });
  it("leaves out sign-up forms that are part of the page and other dialogs", () => {
    const footer = el(50, "div", {}, [el(51, "form", { class: "klaviyo-form" }, [el(52, "h2", {}, [tx(53, "Newsletter")])])]);
    const cart = mut(3000, { adds: [{ parentId: 3, node: el(60, "div", { role: "dialog", class: "cart-drawer" }, [tx(61, "My cart")]) }] });
    expect(brief([...page(0, [footer]), cart])).toEqual([]);
  });
  it("words the step list", () => {
    expect(popupLabel({ t: 0, what: "open", text: "Hi" })).toBe("Klaviyo popup opened: “Hi”");
    expect(popupLabel({ t: 0, what: "close", text: "Hi" })).toBe("Klaviyo popup closed");
  });
});

it("the written account of a recording says the popup opened and closed", () => {
  const d = new RecordingDigest(0);
  d.add([...page(0), ...opens(5300), ...closes(8640)] as unknown as RrEvent[]);
  const text = d.text();
  expect(text).toContain("0:05 A popup opened: “You've received a 15% gift! Continue”");
  expect(text).toContain("The popup closed");
});
