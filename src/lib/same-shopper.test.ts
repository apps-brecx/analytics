import { describe, expect, it } from "vitest";
import { sameShopper, type Account } from "./same-shopper";

const a = (id: string, first: string | null, last: string | null, zip: string | null = null, phone: string | null = null): Account => ({ id, first, last, zip, phone });
describe("sameShopper", () => {
  it("knows one person with two accounts", () => {
    expect(sameShopper(a("1", "Ann", "Lee"), a("1", null, null))).toBe(true);
    expect(sameShopper(a("1", "Ann", "Lee"), a("2", "ANN ", "lee"))).toBe(true);
    expect(sameShopper(a("1", "Ann", "Lee", "10952-1234"), a("2", "Ann", "Gray", "10952"))).toBe(true);
    expect(sameShopper(a("1", "Ann", null, null, "+1 (555) 010-2000"), a("2", null, null, null, "5550102000"))).toBe(true);
  });
  it("keeps others apart, also in the same home", () => {
    expect(sameShopper(a("1", "Ann", "Lee", "10952"), a("2", "Tom", "Lee", "10952"))).toBe(false);
    expect(sameShopper(a("1", "Ann", "Lee", "10952"), a("2", "Ann", "Gray", "60601"))).toBe(false);
    expect(sameShopper(a("1", "A", "Lee"), a("2", "A", "Lee"))).toBe(false);
    expect(sameShopper(a("1", null, null), a("2", null, null))).toBe(false);
  });
});
