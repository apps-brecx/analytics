import { describe, expect, it } from "vitest";
import { columnKind, compareKeys, sortKey } from "./table-sort";

const now = new Date("2026-12-21T12:00:00Z");
const v = (s: string) => sortKey(s, now);

describe("sortKey", () => {
  it("reads money, counts, percents and ratios", () => {
    expect(v("$1,234")).toMatchObject({ kind: "number", v: 1234 });
    expect(v("$12.50")).toMatchObject({ kind: "number", v: 12.5 });
    expect(v("-$45")).toMatchObject({ kind: "number", v: -45 });
    expect(v("−$45")).toMatchObject({ kind: "number", v: -45 });
    expect(v("12.3%")).toMatchObject({ kind: "number", v: 12.3 });
    expect(v("2.31x")).toMatchObject({ kind: "number", v: 2.31 });
    expect(v("1.2k")).toMatchObject({ kind: "number", v: 1200 });
    expect(v("$1,234\n12 purchases")).toMatchObject({ kind: "number", v: 1234 });
    expect(v("14.5")).toMatchObject({ kind: "number", v: 14.5 });
  });
  it("treats dashes and blanks as empty", () => {
    for (const s of ["–", "—", "-", "", "  ", "pending", "Not known"]) expect(v(s)).toBeNull();
  });
  it("reads lengths of time", () => {
    expect(v("1m 5s")).toMatchObject({ kind: "number", v: 65 });
    expect(v("45s")).toMatchObject({ kind: "number", v: 45 });
    expect(v("2h 3m")).toMatchObject({ kind: "number", v: 7380 });
    expect(v("3 days")).toMatchObject({ kind: "number", v: 259200 });
    expect(v("3 orders")).toMatchObject({ kind: "number", v: 3 });
  });
  it("reads dates and times", () => {
    expect(v("2026-12-14")).toMatchObject({ kind: "date", v: Date.UTC(2026, 11, 14) });
    expect(v("Dec 14")).toMatchObject({ kind: "date", v: Date.UTC(2026, 11, 14) });
    expect(v("Mon, Dec 14, 3:04 PM")).toMatchObject({ kind: "date", v: Date.UTC(2026, 11, 14, 15, 4) });
    expect(v("Dec 30")!.v).toBe(Date.UTC(2025, 11, 30)); // no year and in the future: last year
    expect(v("Jan 3, 2025")!.v).toBe(Date.UTC(2025, 0, 3));
    expect(v("5 min ago")!.v).toBeGreaterThan(v("2 days ago")!.v);
  });
  it("keeps words as words", () => {
    expect(v("Meta ads")).toMatchObject({ kind: "text", t: "meta ads" });
    expect(v("#1001")).toMatchObject({ kind: "text" });
  });
});

describe("compareKeys", () => {
  it("sorts numbers biggest first and puts empty cells last both ways", () => {
    const keys = ["$5", "–", "$100", "$20"].map(v);
    const kind = columnKind(keys);
    expect(kind).toBe("number");
    const desc = [...keys].sort((a, b) => compareKeys(a, b, kind, "desc")).map((k) => k?.v ?? null);
    expect(desc).toEqual([100, 20, 5, null]);
    const asc = [...keys].sort((a, b) => compareKeys(a, b, kind, "asc")).map((k) => k?.v ?? null);
    expect(asc).toEqual([5, 20, 100, null]);
  });
  it("sorts words A to Z with numbers inside them in number order", () => {
    const keys = ["Order #1010", "Order #999", "apple"].map(v);
    const out = [...keys].sort((a, b) => compareKeys(a, b, "text", "asc")).map((k) => k!.t);
    expect(out).toEqual(["apple", "order #999", "order #1010"]);
  });
});
