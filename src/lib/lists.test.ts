import { describe, expect, it } from "vitest";
import { cleanIds, cleanListName, isKind, kindWord, toCsv } from "./lists";

describe("saved lists helpers", () => {
  it("keeps only real-looking ids, once each", () => {
    expect(cleanIds(["123", "123", "meta:ad:9", "bad id", 5, "x".repeat(200), "a/b"])).toEqual(["123", "meta:ad:9"]);
    expect(cleanIds("nope")).toEqual([]);
  });
  it("tidies list names", () => {
    expect(cleanListName("  Left   at\ncheckout ")).toBe("Left at checkout");
    expect(cleanListName(42)).toBe("");
    expect(cleanListName("y".repeat(200))).toHaveLength(80);
  });
  it("knows the kinds", () => {
    expect(isKind("session")).toBe(true);
    expect(isKind("email")).toBe(false);
    expect(kindWord("session", 1)).toBe("1 recording");
    expect(kindWord("order", 1200)).toBe("1,200 orders");
  });
  it("writes a CSV that spreadsheets open safely", () => {
    const csv = toCsv({ head: ["Order", "Note"], rows: [{ id: "1", href: "/orders/1", title: "#1001", cells: ["has, comma"] }, { id: "2", href: "/orders/2", title: "=HYPERLINK(1)", cells: ['say "hi"'] }] }, "https://x.test");
    expect(csv.split("\r\n")).toEqual(["Order,Note,Link", '#1001,"has, comma",https://x.test/orders/1', `"'=HYPERLINK(1)","say ""hi""",https://x.test/orders/2`, ""]);
  });
});
