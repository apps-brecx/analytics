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
  it("reads every day of the list once a day, and the last two days in between", () => {
    expect(listDays({ full: "2026-12-24" }, "2026-12-24")).toEqual(["2026-12-23", "2026-12-24"]);
    expect(listDays({ full: "2026-12-23" }, "2026-12-24")).toHaveLength(400);
    expect(listDays(null, "2026-12-24").at(-1)).toBe("2026-12-24");
  });
});
