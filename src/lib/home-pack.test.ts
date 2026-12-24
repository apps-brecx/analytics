import { describe, expect, it } from "vitest";
import { pack, type PackItem } from "./home-pack";

const b = (span: number, h: number, room = 0): PackItem => ({ span, h, room });
const at = (items: PackItem[], cols = 12) => pack(items, cols, 12).map((p) => [p.col, p.top, p.h]);

describe("how Home's blocks fit together", () => {
  it("levels a row when the short card can fill the difference", () => {
    expect(at([b(6, 300, 200), b(6, 500), b(12, 50)])).toEqual([[0, 0, 500], [6, 0, 500], [0, 512, 50]]);
  });
  it("evens out small differences even with nothing to fill them", () => {
    expect(at([b(6, 300), b(6, 330)])).toEqual([[0, 0, 330], [6, 0, 330]]);
  });
  it("never stretches a card far beyond its content", () => {
    expect(at([b(6, 200, 30), b(6, 600), b(12, 50)])).toEqual([[0, 0, 230], [6, 0, 600], [0, 612, 50]]);
  });
  it("moves the next card up under a short one", () => {
    expect(at([b(6, 200), b(6, 600), b(6, 380), b(6, 100)])).toEqual([[0, 0, 200], [6, 0, 600], [0, 212, 380], [6, 612, 100]]);
  });
  it("keeps the order and the rows of the grid", () => {
    expect(at([b(8, 100), b(4, 100), b(7, 100), b(5, 100)])).toEqual([[0, 0, 100], [8, 0, 100], [0, 112, 100], [7, 112, 100]]);
    expect(at([b(8, 100), b(6, 100)])).toEqual([[0, 0, 100], [0, 112, 100]]);
  });
  it("stacks everything in one column on a phone", () => {
    expect(at([b(12, 300, 100), b(12, 200, 100)])).toEqual([[0, 0, 300], [0, 312, 200]]);
  });
  it("never lets two blocks overlap, whatever the arrangement", () => {
    let seed = 7;
    const r = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 300; k++) {
      const items = Array.from({ length: 1 + r(14) }, () => b([2, 3, 4, 5, 6, 7, 8, 9, 12][r(9)], 40 + r(700), r(200))), p = pack(items, 12, 12);
      p.forEach((a, i) => {
        expect(a.h).toBeGreaterThanOrEqual(items[i].h);
        expect(a.h).toBeLessThanOrEqual(items[i].h + items[i].room + 40);
        p.slice(i + 1).forEach((c, j) => {
          const side = a.col + items[i].span <= c.col || c.col + items[i + 1 + j].span <= a.col;
          expect(side || a.top + a.h + 12 <= c.top || c.top + c.h + 12 <= a.top).toBe(true);
        });
      });
    }
  });
  it("copes with an empty page", () => expect(pack([], 12, 12)).toEqual([]));
});
