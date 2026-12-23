import { describe, expect, it } from "vitest";
import { proven, whoClicked, type Click } from "./shopify-email-clicks";

const v = (visitorId: string, sec: number, customerId: string | null = null): Click => ({ visitorId, customerId, at: sec * 1000 });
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
