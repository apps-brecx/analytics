import { expect, it } from "vitest";
import { gateOpen } from "./match-gate";

it("opens only after enough checks, nearly all right", () => {
  expect(gateOpen({ right: 49, wrong: 0 })).toBe(false);
  expect(gateOpen({ right: 50, wrong: 0 })).toBe(true);
  expect(gateOpen({ right: 95, wrong: 5 })).toBe(true);
  expect(gateOpen({ right: 94, wrong: 6 })).toBe(false);
});
it("needs real matches, not only replayed visits", () => {
  expect(gateOpen({ right: 0, wrong: 0 }, { right: 500, wrong: 0 })).toBe(false);
  expect(gateOpen({ right: 20, wrong: 0 }, { right: 30, wrong: 0 })).toBe(true);
  expect(gateOpen({ right: 18, wrong: 2 }, { right: 500, wrong: 0 })).toBe(false);
});
