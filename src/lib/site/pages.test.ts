import { describe, expect, it } from "vitest";
import { labelOfPath, normPath, pageType, typeOfPath } from "./pages";

describe("page types", () => {
  it("puts every product page in one type, also when opened from a collection", () => {
    expect(typeOfPath(normPath("/products/sugar-free-vanilla?variant=1"))).toBe("product");
    expect(normPath("/collections/sugar-free/products/Vanilla-Syrup/")).toBe("/products/vanilla-syrup");
    expect(typeOfPath("/products")).toBe("other");
  });
  it("names the store's own pages one by one", () => {
    expect(typeOfPath("/pages/build-your-bundle")).toBe("p-build-your-bundle");
    expect(pageType("p-build-your-bundle")?.label).toBe("Build your bundle");
    expect(pageType("p-../../x")).toBeNull();
    expect(pageType("nope")).toBeNull();
  });
  it("tells blog posts from blog lists, and the rest", () => {
    expect(typeOfPath("/blogs/recipes/iced-latte")).toBe("article");
    expect(typeOfPath("/blogs/recipes")).toBe("blog");
    expect(typeOfPath("/")).toBe("home");
    expect(typeOfPath("/collections")).toBe("collection");
    expect(typeOfPath("/cart")).toBe("cart");
    expect(typeOfPath("/checkout")).toBe("checkout");
    expect(typeOfPath("/checkout/done")).toBe("thanks");
    expect(typeOfPath("/account/login")).toBe("account");
    expect(typeOfPath("/policies/refund-policy")).toBe("policies");
    expect(typeOfPath("/apps/reviews")).toBe("other");
  });
  it("gives readable names", () => {
    expect(labelOfPath("/products/x-y", new Map([["x-y", "X Y Syrup"]]))).toBe("X Y Syrup");
    expect(labelOfPath("/collections/sugar-free", new Map())).toBe("Sugar free");
    expect(labelOfPath("/checkout/done", new Map())).toBe("Order confirmation");
    expect(labelOfPath("/pages/100%25-bad", new Map())).toBeTruthy();
  });
});
