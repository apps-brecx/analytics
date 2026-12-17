import { describe, expect, it } from "vitest";
import { barScale, clockText, idleStretches, pageIndexAt, pagesOf, spanText } from "./player-timeline";

const meta = (t: number, href: string, width = 390, height = 844) => ({ type: 4, timestamp: t, data: { href, width, height } });
const full = (t: number) => ({ type: 2, timestamp: t, data: {} });
const move = (t: number) => ({ type: 3, timestamp: t, data: { source: 1 } });
const mutation = (t: number) => ({ type: 3, timestamp: t, data: { source: 0 } });

describe("pagesOf", () => {
  it("lists pages with paths, sizes and the no-video card", () => {
    const ev = [meta(1000, "https://syruvia.com/collections/a"), full(1000), move(2000),
      meta(5000, "https://syruvia.com/products/b?variant=1", 1920, 911), full(5000), { type: 5, timestamp: 9000, data: { tag: "sa-no-video" } },
      meta(9500, "https://syruvia.com/"), full(9500)];
    const p = pagesOf(ev);
    expect(p.map((x) => [x.at, x.path, x.vw, x.noVideo, x.noVideoTo])).toEqual([[0, "/collections/a", 390, false, null], [4000, "/products/b?variant=1", 1920, true, 8000], [8500, "/", 390, false, null]]);
    expect(pageIndexAt(p, 0)).toBe(0);
    expect(pageIndexAt(p, 3999)).toBe(1); // within a millisecond counts as the next page
    expect(pageIndexAt(p, 6000)).toBe(1);
    expect(pageIndexAt(p, 99999)).toBe(2);
  });

  it("keeps a page whose first picture was sent again as one page (card, then video)", () => {
    const ev = [meta(0, "https://x/a"), full(0), move(1000),
      meta(3000, "https://x/b"), full(3000), { type: 5, timestamp: 6999, data: { tag: "sa-no-video" } }, meta(7000, "https://x/b"), full(7000), move(8000),
      meta(12000, "https://x/c"), full(12000)];
    const p = pagesOf(ev);
    expect(p.map((x) => [x.at, x.path, x.noVideo, x.noVideoTo])).toEqual([[0, "/a", false, null], [3000, "/b", true, 6999], [12000, "/c", false, null]]);
  });
});

describe("idleStretches", () => {
  it("finds long quiet stretches, ignoring page changes that aren't the visitor (mutations)", () => {
    const ev = [meta(0, "https://x/a"), full(0), move(1000), mutation(5000), mutation(20000), move(30000), meta(38000, "https://x/b"), full(38000), move(41000), move(500000)];
    expect(idleStretches(ev)).toEqual([{ from: 1000, to: 30000 }, { from: 41000, to: 500000 }]);
  });
  it("counts the step list's moments as activity", () => {
    const ev = [meta(0, "https://x/a"), full(0), move(60000)];
    expect(idleStretches(ev, [25000])).toEqual([{ from: 0, to: 25000 }, { from: 25000, to: 60000 }]);
    expect(idleStretches(ev, [5000, 14000, 23000, 32000, 41000, 50500])).toEqual([]);
  });
});

describe("text", () => {
  it("formats clocks and spans", () => {
    expect(clockText(0)).toBe("0:00");
    expect(clockText(65_400)).toBe("1:05");
    expect(clockText(3_725_000)).toBe("1:02:05");
    expect(spanText(45_000)).toBe("45 s");
    expect(spanText(422_000)).toBe("7 min 2 s");
  });
});

describe("barScale", () => {
  it("is linear without compression", () => {
    const s = barScale(10_000, [{ from: 2000, to: 8000 }], false);
    expect(s.toBar(5000)).toBe(0.5);
    expect(s.fromBar(0.25)).toBe(2500);
  });
  it("squeezes idle stretches and maps back the same way", () => {
    // 30 s of activity, then 7 minutes idle, then 8 s
    const total = 30_000 + 420_000 + 8_000;
    const s = barScale(total, [{ from: 30_000, to: 450_000 }], true);
    expect(s.toBar(30_000)).toBeGreaterThan(0.7); // the active part now fills most of the bar
    expect(s.toBar(total)).toBe(1);
    for (const t of [0, 12_345, 31_000, 200_000, 449_000, 455_000, total]) expect(Math.abs(s.fromBar(s.toBar(t)) - t)).toBeLessThan(1);
    // order is kept
    expect(s.toBar(100_000)).toBeLessThan(s.toBar(300_000));
  });
});
