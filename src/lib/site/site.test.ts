import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { elementLabel, flag, outcomeOf, visitorName } from "./common";
import { joinPages, parseChunkMeta } from "./replay";

describe("recorder chunk metadata", () => {
  const q = (s: string) => new URLSearchParams(s);
  it("accepts a well formed chunk", () => {
    const m = parseChunkMeta(q("s=abcdef1234567890&v=0123456789abcdef&p=2&n=0&gz=1&w=390&h=844&t=1700000000000&path=%2Fproducts%2Fx"));
    expect(m).toMatchObject({ s: "abcdef1234567890", page: 2, seq: 0, gz: true, vw: 390, vh: 844, path: "/products/x" });
  });
  it("rejects bad ids, pages and sequence numbers", () => {
    expect(parseChunkMeta(q("s=short&v=0123456789abcdef&p=1&n=0"))).toBeNull();
    expect(parseChunkMeta(q("s=abcdef1234567890&v=0123456789abcdef&p=0&n=0"))).toBeNull();
    expect(parseChunkMeta(q("s=abcdef1234567890&v=0123456789abcdef&p=1&n=-1"))).toBeNull();
    expect(parseChunkMeta(q("s=abcdef12345678'--&v=0123456789abcdef&p=1&n=0"))).toBeNull();
  });
  it("drops a path that is not a site path and silly viewport sizes", () => {
    const m = parseChunkMeta(q("s=abcdef1234567890&v=0123456789abcdef&p=1&n=3&w=999999&path=javascript:alert(1)"));
    expect(m?.path).toBeNull();
    expect(m?.vw).toBeNull();
  });
  it("gzip round trip keeps the events intact", () => {
    const json = JSON.stringify([{ type: 4, timestamp: 1 }, { type: 2, timestamp: 2 }]);
    expect(gunzipSync(gzipSync(Buffer.from(json))).toString()).toBe(json);
  });
});

describe("labels", () => {
  it("gives a visitor the same name every time", () => {
    expect(visitorName("78a00ee32ad54bde9cb3d6f2180e0db3")).toBe(visitorName("78a00ee32ad54bde9cb3d6f2180e0db3"));
    expect(visitorName("78a00ee32ad54bde9cb3d6f2180e0db3")).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ [0-9A-Z]{3}$/);
  });
  it("names a click target by its text, or by what it is", () => {
    expect(elementLabel("Add to cart", "button.btn")).toBe("“Add to cart”");
    expect(elementLabel("Vanilla Syrup", "img")).toBe("Image “Vanilla Syrup”");
    expect(elementLabel("", "span.pd-chip")).toBe("Label (pd-chip)");
    expect(elementLabel(null, "img")).toBe("Image");
  });
  it("shows a flag only for a real country code", () => {
    expect(flag("US")).toBe("🇺🇸");
    expect(flag(null)).toBe("🌐");
    expect(flag("T1")).toBe("🌐");
  });
  it("classifies how a visit ended", () => {
    expect(outcomeOf({ maxStep: 10, pageviews: 4, engagedMs: 90000 })).toBe("purchased");
    expect(outcomeOf({ maxStep: 6, pageviews: 4, engagedMs: 90000 })).toBe("checkout");
    expect(outcomeOf({ maxStep: 4, pageviews: 2, engagedMs: 30000 })).toBe("cart");
    expect(outcomeOf({ maxStep: 1, pageviews: 1, engagedMs: 2000 })).toBe("bounced");
    expect(outcomeOf({ maxStep: 3, pageviews: 2, engagedMs: 20000 })).toBe("product");
  });
});

describe("joining a recording page by page", () => {
  const gz = (evs: unknown[]) => gzipSync(Buffer.from(JSON.stringify(evs)));
  const chunk = (page: number, seq: number, ts: number, evs: unknown[]) => ({ page, seq, ts: new Date(ts), path: `/p${page}`, vw: 390, vh: 844, data: gz(evs) });
  it("shows a page whose first copy never arrived as a 'no video' card, not on top of the previous page", () => {
    const json = joinPages([
      chunk(1, 0, 1000, [{ type: 4, timestamp: 1000 }, { type: 2, timestamp: 1000 }]),
      chunk(1, 1, 2000, [{ type: 3, timestamp: 2000 }]),
      chunk(2, 1, 5000, [{ type: 3, timestamp: 5000, data: { source: 0 } }, { type: 3, timestamp: 9000 }]),
      chunk(3, 0, 12000, [{ type: 4, timestamp: 12000 }, { type: 2, timestamp: 12000 }]),
    ]);
    const evs = JSON.parse(json!) as { type: number; timestamp: number; data?: { tag?: string; href?: string } }[];
    // page 2's own change events are gone; a card stands in from 5 s to 9 s
    expect(evs.map((e) => [e.type, e.timestamp])).toEqual([[4, 1000], [2, 1000], [3, 2000], [4, 5000], [2, 5000], [5, 9000], [4, 12000], [2, 12000]]);
    expect(evs[3].data?.href).toBe("https://syruvia.com/p2");
    expect(JSON.stringify(evs[4])).toContain("No video for this page");
    expect(JSON.stringify(evs[4])).toContain("picks up again on the next page");
  });
  it("is no recording at all when no page was captured", () => {
    expect(joinPages([chunk(1, 1, 1000, [{ type: 3, timestamp: 1000 }])])).toBeNull();
  });
  it("leaves fully captured pages untouched", () => {
    const json = joinPages([chunk(1, 0, 1000, [{ type: 4, timestamp: 1000 }, { type: 2, timestamp: 1000 }]), chunk(1, 1, 3000, [{ type: 3, timestamp: 3000 }])]);
    expect(JSON.parse(json!)).toEqual([{ type: 4, timestamp: 1000 }, { type: 2, timestamp: 1000 }, { type: 3, timestamp: 3000 }]);
  });
});

describe("a page's first picture sent again", () => {
  const gz = (evs: unknown[]) => gzipSync(Buffer.from(JSON.stringify(evs)));
  const chunk = (page: number, seq: number, ts: number, evs: unknown[]) => ({ page, seq, ts: new Date(ts), path: `/p${page}`, vw: 390, vh: 844, data: gz(evs) });
  it("plays the page from the copy sent again, with the card only before it", () => {
    const json = joinPages([
      chunk(1, 0, 1000, [{ type: 4, timestamp: 1000 }, { type: 2, timestamp: 1000 }]),
      chunk(2, 1, 5000, [{ type: 3, timestamp: 5000 }]),
      chunk(2, 2, 7000, [{ type: 3, timestamp: 7000 }, { type: 4, timestamp: 7500 }, { type: 2, timestamp: 7500 }, { type: 3, timestamp: 8000 }]),
    ]);
    const evs = JSON.parse(json!) as { type: number; timestamp: number }[];
    expect(evs.map((e) => [e.type, e.timestamp])).toEqual([[4, 1000], [2, 1000], [4, 5000], [2, 5000], [5, 7499], [4, 7500], [2, 7500], [3, 8000]]);
    expect(JSON.stringify(evs[3])).toContain("picks up in a moment");
  });
});
