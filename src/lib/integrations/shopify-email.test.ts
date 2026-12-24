import { describe, expect, it } from "vitest";
import { emailDays, listDays } from "./shopify-email";

const row = (day: string, sends = "0") => ({ day, engagements_sends: sends, engagements_unique_views: "3", engagements_unique_clicks: sends === "0" ? "0" : "1", engagements_unsubscribes: null });

describe("Shopify's email report", () => {
  it("gives one entry per day with activity", () => {
    const quiet = { ...row("2026-12-02"), engagements_unique_views: "0" };
    expect(emailDays([row("2026-12-01T00:00:00Z", "100"), quiet], "2026-12-01", "2026-12-02")).toEqual([{ day: "2026-12-01", recipients: 100, opens: 3, clicks: 1, unsubscribes: 0 }]);
  });
  it("refuses an incomplete answer, so good days are never replaced with nothing", () => {
    expect(() => emailDays([row("2026-12-01")], "2026-12-01", "2026-12-02")).toThrow("no row for 2026-12-02");
    expect(() => emailDays([row("2026-12-01", "x")], "2026-12-01", "2026-12-01")).toThrow("no number");
  });
  it("reads the list a few days at a time: the last two, then days never read, then those read longest ago", () => {
    const today = "2026-12-24", read: Record<string, number> = {};
    expect(listDays(null, today).slice(0, 3)).toEqual(["2026-12-24", "2026-12-23", "2026-12-22"]);
    let runs = 0;
    while (Object.keys(read).length < 400 && runs < 20) { runs++; for (const d of listDays({ read }, today)) read[d] = runs; }
    expect(runs).toBe(5);
    const next = listDays({ read }, today);
    expect(next).toHaveLength(40);
    const left = Object.keys(read).filter((d) => !next.includes(d)), newest = Math.max(...next.slice(2).map((d) => read[d]));
    expect(left.every((d) => read[d] >= newest)).toBe(true);
    expect(listDays({ read }, "2026-12-25")[0]).toBe("2026-12-25");
  });
});
