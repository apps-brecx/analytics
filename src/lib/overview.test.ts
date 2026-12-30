import { describe, expect, it } from "vitest";
import { adSentence, bars, bestTimes, channelState, daysLeft, emailCountsOnly, emailSentence, funnelSentence, health, hoursLabel, lastWeek, openTrend, pageName, pathCounts, searchGroup, searchSentence, tellApart, times, usd, worstStep, type ChannelFigures } from "./overview";
import { eachDay } from "./tz";

const figures = (sales: number, spend: number, profit: number): ChannelFigures => ({ sales, spend, profit, orders: 10, newOrders: 5, impressions: 1000, clicks: 50 });

describe("how a channel is doing", () => {
  it("compares with before, allowing 5% of noise", () => {
    expect(health(96, 100)).toBe("good");
    expect(health(90, 100)).toBe("warn");
    expect(health(90, 100, "down")).toBe("good");
    expect(health(110, 100, "down")).toBe("warn");
    expect(health(1, null)).toBe("none");
    expect(health(null, 1)).toBe("none");
  });
  it("names the state from what is left after the cost", () => {
    expect(channelState(200, 1000, 3000).label).toBe("Doing well");
    expect(channelState(-50, 1000, 3000).label).toBe("About break even");
    expect(channelState(-200, 1000, 3000).label).toBe("Losing money");
    expect(channelState(50, 0, 100).label).toBe("Doing well");
    expect(channelState(0, 0, 0).label).toBe("Nothing yet");
  });
  it("says how many times as much", () => {
    expect([1.5, 2, 3.04, 3.5, 12.4, Infinity].map(times)).toEqual([null, "twice", "3 times", "3.5 times", "12 times", null]);
  });
  it("splits off the last 7 days only when there are at least 14", () => {
    const d = (sales: number) => ({ sales, spend: 10 });
    expect(lastWeek(Array(13).fill(d(10)))).toBeNull();
    expect(lastWeek([...Array(7).fill(d(10)), ...Array(7).fill(d(30))])).toEqual({ last: 3, before: 1 });
    expect(lastWeek(Array(14).fill({ sales: 0, spend: 0 }))).toBeNull();
  });
  it("tells the money first, then what changed", () => {
    expect(adSentence(figures(0, 0, 0), null, 2, null)).toBe("No ads ran in these dates.");
    expect(adSentence(figures(2000, 1000, 700), figures(1000, 300, 400), 2, null)).toBe("Lost **$300** after ad cost. Spend is **3.3 times what it was** before, and every $1 brings $2.00 instead of $3.33.");
    expect(adSentence(figures(2000, 1000, 700), null, 2, { last: 2.5, before: 1.8 })).toBe("Lost **$300** after ad cost, but the last 7 days bring **$2.50** for every $1, up from $1.80 before that.");
    expect(adSentence(figures(3000, 1000, 1500), null, 2, { last: 2.5, before: 3.2 })).toBe("Made **$500** after ad cost. The last 7 days bring **$2.50** for every $1, down from $3.20 before that.");
    expect(adSentence(figures(3000, 1000, 1500), figures(2900, 1000, 1500), 2, null)).toBe("Made **$500** after ad cost. Every $1 brings $3.00 in sales, about the same as before.");
  });
  it("warns when fewer people open the emails", () => {
    const d = (opens: number) => ({ sent: 1000, opens }), o = openTrend([...Array(7).fill(d(400)), ...Array(7).fill(d(200))]);
    expect(o).toEqual({ first: 0.4, last: 0.2 });
    expect(openTrend([...Array(7).fill({ sent: 1, opens: 1 }), ...Array(7).fill(d(200))])).toBeNull();
    expect(emailSentence({ now: 300, was: 100 }, 0.3, o)).toBe("Email and texts bring **3 times the sales** of the period before. Watch the opens: they went from 40% in the first week to 20% in the last.");
    expect(emailSentence({ now: 80, was: 100 }, 0.3, null)).toBe("Email and texts bring **20% less** sales than the period before.");
    expect(emailSentence({ now: 80, was: null }, 0.3, null)).toBe("Email and texts bring **30%** of all sales.");
    expect(emailSentence({ now: 0, was: 100 }, 0, null)).toBe("No sales from email or texts in these dates.");
  });
  it("draws long dates by week, losing nothing", () => {
    const days = eachDay("2026-01-01", "2026-04-10").map((day) => ({ day, sales: 1 }));
    expect(bars(days.slice(0, 62), ["sales"])).toMatchObject({ unit: "day" });
    const w = bars(days, ["sales"]);
    expect(w.unit).toBe("week");
    expect(w.rows.reduce((a, r) => a + r.v[0], 0)).toBe(100);
    expect(w.rows[w.rows.length - 1].label).toBe("Apr 4 to Apr 10");
  });
  it("puts the minus before the dollar sign", () => expect(usd(-1234.4)).toBe("\u2212$1,234"));
});

describe("the website", () => {
  const all = { all: [1000, 600, 100, 40, 30], mobile: [800, 450, 70, 25, 15], desktop: [200, 150, 30, 15, 15] };
  it("points at the step losing the most people who had a cart", () => {
    expect(worstStep(all.all)).toBe(2);
    expect(worstStep([10, 5, 4, 4, 1])).toBe(3);
    expect(worstStep([10, 0, 0, 0, 0])).toBeNull();
  });
  it("says it in one sentence", () => {
    expect(funnelSentence("all", all)).toBe("Of every 100 visits, 10 add to cart and **3 buy**. More than half of the carts never reach checkout.");
    expect(funnelSentence("mobile", all)).toBe("On phones, of every 100 visits, 9 add to cart and **2 buy**, fewer than on computers.");
    expect(funnelSentence("all", { ...all, all: [0, 0, 0, 0, 0] })).toBe("No visits in these dates.");
  });
  it("counts orders by visits and by time from the first one", () => {
    const H = 3_600_000, p = (n: number, h: number) => ({ channels: Array(n).fill("email"), ts: h * H, firstTs: 0 });
    expect(pathCounts([p(1, 0.5), p(2, 5), p(3, 30), p(4, 100), p(9, 300), { channels: [], ts: 1, firstTs: null }])).toEqual({ visits: [1, 1, 1, 2], wait: [1, 1, 1, 1, 1] });
  });
  it("knows our name however it is spelled, and other brands", () => {
    for (const q of ["syruvia", "Syruvia syrup", "syrubia", "siruvia coffee", "syru via"]) expect(searchGroup(q), q).toBe("ours");
    for (const q of ["coffee syrup", "sugar free syrups", "vanilla syrup for coffee"]) expect(searchGroup(q), q).toBe("flavor");
    expect(searchGroup("torani vanilla syrup")).toBe("brand");
    expect(searchGroup("  ")).toBe("unknown");
    expect(searchGroup(null)).toBe("unknown");
  });
  it("compares people who search our name with the rest", () => {
    const rows = [{ group: "ours" as const, visits: 100, orders: 20, sales: 1 }, { group: "flavor" as const, visits: 50, orders: 2, sales: 1 }];
    expect(searchSentence(rows)).toBe("Most people from Google search for **Syruvia by name**, and they buy 5 times as often as people looking for a flavor.");
    expect(searchSentence([{ group: "unknown", visits: 9, orders: 0, sales: 0 }])).toBe("Google has not told us any searches for these dates.");
  });
  it("names pages as a person would", () => {
    const m = new Map([["vanilla", "Vanilla Syrup"]]);
    expect(["/", "/products/vanilla", "/products/old-one", "/collections/all", "/collections/sugar-free", "/pages/about-us", "/cart"].map((p) => pageName(p, m)))
      .toEqual(["Home page", "Vanilla Syrup", "Old one", "All products", "Sugar free (collection)", "About us", "Cart"]);
  });
});

describe("products", () => {
  it("tells products with one name apart by their addresses", () => {
    const r = tellApart([{ title: "Pick", handle: "custom-pack-sugar-free-6-pk" }, { title: "Pick", handle: "custom-pack-classic-4-pk" }, { title: "Vanilla", handle: "vanilla" }]);
    expect(r.map((x) => x.title)).toEqual(["Pick: sugar free 6 pack", "Pick: classic 4 pack", "Vanilla"]);
  });
  it("says how long the stock lasts, leaving out packs made to order", () => {
    expect(daysLeft({ stock: 60, sold30: 60 })).toBe(30);
    expect(daysLeft({ stock: -3, sold30: 60 })).toBe(0);
    expect(daysLeft({ stock: -500, sold30: 60 })).toBeNull();
    expect(daysLeft({ stock: 10, sold30: 0 })).toBeNull();
  });
});

describe("when people buy", () => {
  const days = eachDay("2026-11-02", "2026-11-29"); // four whole weeks, Monday to Sunday
  const rows = days.flatMap((day) => [{ day, hour: 10, orders: 10, sales: 300 }, { day, hour: 20, orders: 8, sales: 200 }]);
  it("averages per whole day", () => {
    const t = bestTimes(rows, days);
    expect(t.weekday?.[0]).toEqual({ orders: 18, sales: 500 });
    expect(t.blocks[2]).toEqual({ orders: 10, sales: 300 });
    expect(t.note).toBeNull();
    expect(t.say).toContain("and from");
  });
  it("says so when one big day makes a weekday look good", () => {
    const t = bestTimes([...rows, { day: "2026-11-27", hour: 10, orders: 82, sales: 9 }], days);
    expect(t.note).toBe("Friday looks high because of Nov 27 (100 orders); other Fridays bring about 18.");
  });
  it("leaves out weekdays for short dates and other days' orders", () => {
    const t = bestTimes([...rows, { day: "2026-12-01", hour: 1, orders: 99, sales: 9 }], days.slice(0, 3));
    expect(t.weekday).toBeNull();
    expect(t.blocks[0].orders).toBe(0);
    expect(bestTimes([], days.slice(0, 1)).say).toBe("No orders in these dates.");
  });
  it("writes hours the way people say them", () => {
    expect([hoursLabel(20, 23), hoursLabel(10, 13), hoursLabel(21, 24), hoursLabel(0, 3)]).toEqual(["8 to 11 PM", "10 AM to 1 PM", "9 PM to 12 AM", "12 to 3 AM"]);
  });
});

describe("emailCountsOnly", () => {
  const today = "2026-12-30", day = { from: today, to: today };
  it("shows counts for today, whose opens are of earlier emails", () => {
    expect(emailCountsOnly(day, today, 990, 25)).toBe(true);
    expect(emailCountsOnly(day, today, 990, 2000)).toBe(true);
  });
  it("shows shares for longer ranges, unless more was opened than sent", () => {
    expect(emailCountsOnly({ from: "2026-12-28", to: today }, today, 18649, 83435)).toBe(false);
    expect(emailCountsOnly({ from: "2026-12-29", to: "2026-12-29" }, today, 90, 10)).toBe(true);
  });
});
