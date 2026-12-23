import { describe, expect, it } from "vitest";
import { pickVisits, proven, whoClicked, type Click } from "./shopify-email-clicks";

const v = (visitorId: string, sec: number, customer: string | null = null): Click => ({ visitorId, customer, at: sec * 1000 });
describe("whoClicked", () => {
  const me = v("me", 1000);
  it("names the only customer who clicked", () => expect(whoClicked(["1"], me, [], 60)).toEqual({ customer: "1" }));
  it("sets aside customers whose own visit we know", () => expect(whoClicked(["1", "2"], me, [v("b", 990, "2")], 60)).toEqual({ customer: "1" }));
  it("names nobody when two fit, or two unknown visits could own the click", () => {
    expect(whoClicked(["1", "2"], me, [], 60)).toBe("several");
    expect(whoClicked(["1"], me, [v("b", 960)], 60)).toBe("several");
  });
  it("ignores visits too far away to share a click", () => expect(whoClicked(["1"], me, [v("b", 900)], 60)).toEqual({ customer: "1" }));
  it("says none when Shopify lists nobody", () => expect(whoClicked([], me, [], 60)).toBe("none"));
});
it("names nobody until 20 known shoppers were checked and 95% were right", () => {
  expect(proven({ right: 19, wrong: 0 })).toBe(false);
  expect(proven({ right: 19, wrong: 1 })).toBe(true);
  expect(proven({ right: 18, wrong: 2 })).toBe(false);
});
it("starts with a visit that matters, since Shopify may answer only one question a run", () => {
  const first = (right: number, run: number) => pickVisits(["new"], ["known"], { right, wrong: 0 }, run)[0];
  expect(pickVisits(["new"], ["known"], { right: 5, wrong: 0 }, 1)).toEqual(["known"]);
  expect([0, 1, 2, 3].map((r) => first(30, r))).toEqual(["known", "new", "known", "new"]);
  expect([0, 1, 2, 3, 4, 5].map((r) => first(80, r))).toEqual(["known", "new", "new", "new", "new", "known"]);
});
