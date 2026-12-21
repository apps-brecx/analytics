import { describe, expect, it } from "vitest";
import { cleanDates, cleanEmail, readSession, safeNext, sessionValue } from "./users";

describe("sessions", () => {
  it("accepts its own cookie and rejects edits", () => {
    const v = sessionValue("abc123");
    expect(readSession(v)?.userId).toBe("abc123");
    expect(readSession(v.replace("abc123", "xyz789"))).toBeNull();
    expect(readSession("abc123.1.zzz")).toBeNull();
    expect(readSession("")).toBeNull();
  });
  it("expires after 400 days", () => {
    expect(readSession(sessionValue("abc", Date.now() - 401 * 86400_000))).toBeNull();
    expect(readSession(sessionValue("abc", Date.now() - 399 * 86400_000))).not.toBeNull();
  });
});

describe("remembered dates", () => {
  it("keeps presets as presets (rolling) and custom dates as dates", () => {
    expect(cleanDates({ range: "7d" })).toBe("range=7d&compare=previous_period");
    expect(cleanDates({ range: "custom", from: "2026-11-01", to: "2026-11-30", compare: "previous_year" })).toBe("range=custom&from=2026-11-01&to=2026-11-30&compare=previous_year");
  });
  it("drops anything that isn't a valid date setting", () => {
    expect(cleanDates({ range: "forever" })).toBe("");
    expect(cleanDates({ range: "custom", from: "x", to: "y" })).toBe("");
    expect(cleanDates({ range: "30d", compare: "custom", cfrom: "bad" })).toBe("range=30d&compare=previous_period");
  });
});

describe("inputs", () => {
  it("only allows same-site return paths", () => {
    expect(safeNext("/attribution?x=1")).toBe("/attribution?x=1");
    expect(safeNext("//evil.com")).toBe("/");
    expect(safeNext("https://evil.com")).toBe("/");
    expect(safeNext("/\\evil.com")).toBe("/");
  });
  it("normalizes emails", () => {
    expect(cleanEmail("  Duvy@Example.COM ")).toBe("duvy@example.com");
    expect(cleanEmail("not an email")).toBe("");
  });
});

describe("dates from the address", () => {
  it("reads what the page shows, with the default comparison spelled out", async () => {
    const { datesFromAddress } = await import("./remembered-dates");
    expect(datesFromAddress(new URLSearchParams("range=today"))).toBe("range=today&compare=previous_period");
    expect(datesFromAddress(new URLSearchParams("range=custom&from=2026-12-15&to=2026-12-15&find=x"))).toBe("range=custom&from=2026-12-15&to=2026-12-15&compare=previous_period");
    expect(datesFromAddress(new URLSearchParams("sku=abc"))).toBe("");
    expect(datesFromAddress(new URLSearchParams("model=markov&window=7"))).toBe("model=markov&window=7");
    expect(datesFromAddress(new URLSearchParams("range=7d&model=nope&window=5"))).toBe("range=7d&compare=previous_period");
  });
  it("keeps earlier picks for whatever a page doesn't name", async () => {
    const { mergeDates } = await import("./remembered-dates");
    const kept = "range=7d&compare=previous_year&model=markov&window=7";
    expect(mergeDates(kept, "range=today&compare=previous_period")).toBe("range=today&compare=previous_period&model=markov&window=7");
    expect(mergeDates(kept, "model=house")).toBe("range=7d&compare=previous_year&model=house&window=7");
    expect(mergeDates("", "window=90")).toBe("window=90");
  });
  it("menu links keep each page's own filters but not page numbers or header filters", async () => {
    const { pageFilters } = await import("./nav-memory");
    expect(pageFilters("/site/sessions", new URLSearchParams("range=7d&dev=mobile&p=3&model=house&sort=long"))).toBe("dev=mobile&sort=long");
    expect(pageFilters("/journeys", new URLSearchParams("page=4&path=a"))).toBe("path=a");
    expect(pageFilters("/site/heatmaps", new URLSearchParams("page=%2Fcart"))).toBe("page=%2Fcart");
  });
});
