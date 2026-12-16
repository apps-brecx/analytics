import { describe, expect, it } from "vitest";
import { pageKey } from "./back-trail";

describe("pageKey", () => {
  it("treats dates, filters and tabs as the same page", () => {
    expect(pageKey("/products/p7", "?range=30d&tab=profit")).toBe("/products/p7");
    expect(pageKey("/live", "")).toBe("/live");
  });
  it("tells records apart when the address names them", () => {
    expect(pageKey("/journeys", "?order=1&range=7d")).toBe("/journeys?order=1");
    expect(pageKey("/journeys", "?range=7d")).toBe("/journeys");
    expect(pageKey("/products/item", "?title=Gift%20card&tab=customers")).toBe("/products/item?title=Gift card");
    expect(pageKey("/products/sku", "?sku=SY-1")).toBe("/products/sku?sku=SY-1");
  });
});
