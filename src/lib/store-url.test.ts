import { describe, expect, it } from "vitest";
import { fullUrl } from "./store-url";

describe("fullUrl", () => {
  it("puts the store in front of paths", () => {
    expect(fullUrl("/products/maple?x=1")).toBe("https://syruvia.com/products/maple?x=1");
    expect(fullUrl("/")).toBe("https://syruvia.com/");
  });
  it("keeps full addresses", () => {
    expect(fullUrl("https://www.google.com/search?q=a")).toBe("https://www.google.com/search?q=a");
    expect(fullUrl("//cdn.example.com/a")).toBe("https://cdn.example.com/a");
    expect(fullUrl("instagram.com/p/1")).toBe("https://instagram.com/p/1");
  });
  it("gives nothing for empty or odd values", () => {
    expect(fullUrl(null)).toBeNull();
    expect(fullUrl("")).toBeNull();
    expect(fullUrl("android-app://com.google")).toBeNull();
  });
});
