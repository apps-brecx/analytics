import { describe, expect, it } from "vitest";
import { zoomOut } from "./chart-zoom";

const day = "?range=custom&from=2026-12-15&to=2026-12-15";
describe("zoomOut", () => {
  it("goes back to the dates the day was opened from", () => {
    expect(zoomOut(day, "range=7d")).toEqual({ href: "/?range=7d", label: "Last 7 days" });
    const r = zoomOut(day, "range=custom&from=2026-12-01&to=2026-12-20");
    expect(r.href).toBe("/?range=custom&from=2026-12-01&to=2026-12-20");
    expect(r.label).toBe("Dec 1 – Dec 20, 2026");
  });
  it("keeps a model or comparison changed while on the day", () => {
    expect(zoomOut(`${day}&compare=none&model=markov`, "range=7d").href).toBe("/?range=7d&compare=none&model=markov");
  });
  it("puts hand-picked comparison dates back with their own dates, and never carries the day's", () => {
    const was = "range=custom&from=2026-12-10&to=2026-12-20&compare=custom&cfrom=2026-11-10&cto=2026-11-20";
    expect(zoomOut(day, was).href).toBe(`/?${was}`);
    expect(zoomOut(`${day}&compare=custom&cfrom=2026-12-14&cto=2026-12-14`, "range=30d").href).toBe("/?range=30d");
  });
  it("offers the last 30 days when nothing usable is remembered", () => {
    for (const from of [null, "", "range=zzz", "range=custom&from=x&to=y"]) expect(zoomOut(day, from)).toEqual({ href: "/?range=30d", label: "Last 30 days" });
  });
});
