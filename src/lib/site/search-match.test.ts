import { describe, expect, it } from "vitest";
import { fromSpot, matchAdClick, matchGa, matchGsc, merge, normPath, searchShort, type AdClick, type AdTermRow } from "./search-match";

const row = (p: Partial<AdTermRow>): AdTermRow => ({ date: "2026-12-16", level: "adgroup", campaignId: "c1", adGroupId: "g1", keyword: "", device: "MOBILE", term: "x", clicks: 1, ...p });
const click = (p: Partial<AdClick> = {}): AdClick => ({ date: "2026-12-16", campaignId: "c1", adGroupId: "g1", keyword: null, device: "MOBILE", ...p });

describe("fromSpot", () => {
  it("is exact only when one search covers every click", () => {
    expect(fromSpot([{ q: "caramel syrup", clicks: 2 }], 2)).toEqual({ exact: true, terms: [{ q: "caramel syrup", clicks: 2 }], hidden: 0 });
    // a third click went to a search Google keeps private: can't be sure
    expect(fromSpot([{ q: "caramel syrup", clicks: 2 }], 3)).toMatchObject({ exact: false, hidden: 1 });
    expect(fromSpot([{ q: "a", clicks: 1 }, { q: "b", clicks: 3 }], 4)).toMatchObject({ exact: false, terms: [{ q: "b", clicks: 3 }, { q: "a", clicks: 1 }] });
    // no click count to compare with: never exact
    expect(fromSpot([{ q: "a", clicks: 1 }], null)?.exact).toBe(false);
  });
  it("says when Google named nothing", () => {
    expect(fromSpot([], 2)).toEqual({ exact: false, terms: [], hidden: 2 });
    expect(fromSpot([], null)).toBeNull();
  });
  it("adds up a search listed twice", () => {
    expect(merge([{ q: "a", clicks: 1 }, { q: "a", clicks: 2 }, { q: "b", clicks: 0 }])).toEqual([{ q: "a", clicks: 3 }]);
  });
});

describe("matchAdClick", () => {
  const clicks = [click(), click({ device: "DESKTOP" })];
  it("uses the ad group on the click's device (Shopping)", () => {
    const rows = [row({ term: "sugar free syrup" }), row({ term: "vanilla syrup", device: "DESKTOP" })];
    expect(matchAdClick(click(), rows, clicks)).toEqual({ exact: true, terms: [{ q: "sugar free syrup", clicks: 1 }], hidden: 0 });
  });
  it("prefers the keyword level (search ads) and counts only that keyword's clicks", () => {
    const c = click({ keyword: "coffee syrup" });
    const rows = [row({ level: "keyword", keyword: "coffee syrup", term: "coffee syrup sale" }), row({ term: "coffee syrup sale" }), row({ term: "other" })];
    expect(matchAdClick(c, rows, [c, click({ keyword: "other kw" })])).toMatchObject({ exact: true, terms: [{ q: "coffee syrup sale" }] });
  });
  it("falls back to the campaign for Performance Max", () => {
    const c = click({ adGroupId: null, campaignId: "pm" });
    const rows = [row({ level: "pmax", campaignId: "pm", adGroupId: "", term: "boba pearls", clicks: 3 }), row({ level: "pmax", campaignId: "pm", adGroupId: "", term: "tapioca", clicks: 1 })];
    expect(matchAdClick(c, rows, [c, c, c, c])).toEqual({ exact: false, terms: [{ q: "boba pearls", clicks: 3 }, { q: "tapioca", clicks: 1 }], hidden: 0 });
  });
  it("uses all devices when Google gave none", () => {
    const rows = [row({ device: "", term: "a" })];
    expect(matchAdClick(click(), rows, clicks)).toMatchObject({ exact: false, terms: [{ q: "a" }], hidden: 1 });
  });
  it("ignores other days and campaigns", () => {
    expect(matchAdClick(click(), [row({ date: "2026-12-15" }), row({ campaignId: "c2" })], clicks)).toBeNull();
  });
});

describe("matchGa", () => {
  const t = Date.parse("2026-12-16T15:04:00Z");
  const ga = (p: Partial<{ at: number; page: string; device: string; country: string; query: string; sessions: number }>) => ({ at: t, page: "/products/caramel", device: "mobile", country: "US", query: "q", sessions: 1, ...p });
  it("pairs a visit with Google Analytics' session in the same minute, page, device and country", () => {
    const m = matchGa([{ id: "v1", at: t + 25_000, page: "/products/caramel/", device: "mobile", country: "US" }], [ga({ query: "caramel syrup" }), ga({ device: "desktop", query: "nope" })]);
    expect(m.get("v1")).toEqual({ exact: true, terms: [{ q: "caramel syrup", clicks: 1 }], hidden: 0 });
  });
  it("uses each GA session once, closest first", () => {
    const m = matchGa([{ id: "far", at: t + 90_000, page: "/products/caramel", device: "mobile", country: "US" }, { id: "near", at: t + 5_000, page: "/products/caramel", device: "mobile", country: "US" }], [ga({ query: "a" })]);
    expect(m.get("near")?.terms[0].q).toBe("a");
    expect(m.has("far")).toBe(false);
  });
  it("gives likely searches when equally close sessions disagree", () => {
    const m = matchGa([{ id: "v", at: t, page: "/products/caramel", device: "mobile", country: "US" }], [ga({ query: "a" }), ga({ query: "b" })]);
    expect(m.get("v")).toMatchObject({ exact: false });
    expect(m.get("v")!.terms.map((x) => x.q).sort()).toEqual(["a", "b"]);
  });
  it("needs the visit within 2 minutes", () => {
    expect(matchGa([{ id: "v", at: t + 3 * 60_000, page: "/products/caramel", device: "mobile", country: "US" }], [ga({})]).size).toBe(0);
  });
});

describe("matchGsc", () => {
  const rows = [
    { date: "2026-12-14", page: "/products/caramel", device: "MOBILE", query: "", clicks: 3 },
    { date: "2026-12-14", page: "/products/caramel", device: "MOBILE", query: "syruvia caramel", clicks: 3 },
    { date: "2026-12-14", page: "/products/caramel", device: "DESKTOP", query: "", clicks: 2 },
    { date: "2026-12-14", page: "/products/caramel", device: "DESKTOP", query: "caramel syrup", clicks: 1 },
  ];
  it("is exact when one search brought every click to the page that day on that device", () => {
    expect(matchGsc({ date: "2026-12-14", page: "/products/caramel?variant=1", device: "MOBILE" }, rows)).toEqual({ exact: true, terms: [{ q: "syruvia caramel", clicks: 3 }], hidden: 0 });
  });
  it("counts clicks on private searches", () => {
    expect(matchGsc({ date: "2026-12-14", page: "/products/caramel", device: "DESKTOP" }, rows)).toMatchObject({ exact: false, hidden: 1 });
  });
  it("has nothing for a page with no Google clicks", () => {
    expect(matchGsc({ date: "2026-12-14", page: "/", device: "MOBILE" }, rows)).toBeNull();
  });
});

describe("words", () => {
  it("normalizes paths", () => {
    expect(normPath("/Products/Caramel/?x=1")).toBe("/products/caramel");
    expect(normPath(null)).toBe("/");
  });
  it("says it shortly", () => {
    expect(searchShort({ exact: true, terms: [{ q: "a", clicks: 1 }] })).toBe("searched “a”");
    expect(searchShort({ exact: false, terms: [{ q: "a", clicks: 2 }, { q: "b", clicks: 1 }, { q: "c", clicks: 1 }] })).toBe("likely searched “a” or 2 others");
    expect(searchShort({ exact: false, terms: [], keyword: "k" })).toBe("ad keyword “k”");
    expect(searchShort(null)).toBeNull();
  });
});

describe("pacificHour", () => {
  it("puts an instant on Search Console's Pacific clock", async () => {
    const { pacificHour } = await import("../integrations/google-searches");
    expect(pacificHour(new Date("2026-12-17T14:30:00-08:00"))).toBe("2026-12-17T14");
    expect(pacificHour(new Date("2026-12-17T03:10:00Z"))).toBe("2026-12-16T19");
    expect(pacificHour(new Date("nope"))).toBe("");
  });
});
