import { describe, expect, it } from "vitest";
import { BLANK, cellsKind, isOff, matches, numberLabel, rangeStops, readCell, valueOptions } from "./table-filter";

const cells = (...t: string[]) => t.map((x) => readCell(x));

describe("reading cells", () => {
  it("offers a cell's first line, keeps the rest searchable", () => {
    const c = readCell("Jane Doe\n2nd order · NY");
    expect(c.values).toEqual(["Jane Doe"]);
    expect(valueOptions([c])[0].find).toContain("2nd order");
  });
  it("offers each chip on its own and calls empty cells blank", () => {
    expect(readCell("Sale\nCODE10", ["Sale", "CODE10"]).values).toEqual(["Sale", "CODE10"]);
    expect(readCell("–").values).toEqual([BLANK]);
  });
  it("counts values, A to Z, blanks last", () => {
    expect(valueOptions(cells("Meta", "–", "Google", "Meta")).map((o) => [o.value, o.n])).toEqual([["Google", 1], ["Meta", 2], [BLANK, 1]]);
  });
  it("shows a number as written, without the change beside it", () => {
    expect(numberLabel("$1,234.50 ▲ 12%")).toBe("$1,234.50");
    expect(numberLabel("−4.5% x")).toBe("−4.5%");
    expect(numberLabel("1m 05s")).toBe("1m 05s");
    expect(numberLabel("2.31x")).toBe("2.31x");
  });
});

describe("filtering", () => {
  it("ticks: any ticked value; none ticked is no filter", () => {
    const [a, b] = [readCell("x", ["Sale", "A"]), readCell("B")];
    expect(matches(a, { type: "values", on: ["A"] })).toBe(true);
    expect(matches(b, { type: "values", on: ["A"] })).toBe(false);
    expect(isOff({ type: "values", on: [] })).toBe(true);
  });
  it("ranges include both ends and leave out blanks", () => {
    const f = { type: "range" as const, kind: "number" as const, lo: 10, hi: 20 };
    expect(cells("$9.99", "$10", "$20.00", "$20.01", "–").map((c) => matches(c, f))).toEqual([false, true, true, false, false]);
    expect(matches(readCell("–"), { ...f, lo: null, hi: null })).toBe(true);
  });
  it("dates over several days stop on whole days", () => {
    const c = cells("Dec 14, 2026, 9:05 AM", "Dec 14, 2026, 8:00 PM", "Dec 16, 2026");
    expect(cellsKind(c)).toBe("date");
    const s = rangeStops(c, "date");
    expect(s.map((x) => x.label)).toEqual(["Dec 14", "Dec 16"]);
    expect(c.map((x) => matches(x, { type: "range", kind: "date", lo: null, hi: s[0].to }))).toEqual([true, true, false]);
  });
  it("keeps the smallest and largest when a column has many values", () => {
    const s = rangeStops(cells(...Array.from({ length: 500 }, (_, i) => String(i * i))), "number");
    expect(s.length).toBeLessThanOrEqual(60);
    expect([s[0].from, s[s.length - 1].to]).toEqual([0, 499 * 499]);
  });
});
