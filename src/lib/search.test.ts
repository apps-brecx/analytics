import { describe, expect, it } from "vitest";
import { emailFingerprint, parseQuery, productHref, searchWords, titleScore } from "./search";
import { hashEmail } from "./integrations/shopify";

describe("parseQuery", () => {
  it("drops a leading # from order numbers and keeps the digits", () => {
    const p = parseQuery("  #48213 ")!;
    expect(p.raw).toBe("#48213");
    expect(p.term).toBe("48213");
    expect(p.digits).toBe("48213");
    expect(p.email).toBeNull();
  });
  it("needs two characters", () => {
    expect(parseQuery("#")).toBeNull();
    expect(parseQuery("a")).toBeNull();
    expect(parseQuery("")).toBeNull();
  });
  it("recognises an email and lower-cases it", () => {
    expect(parseQuery("Jane.Doe@Example.com")!.email).toBe("jane.doe@example.com");
    expect(parseQuery("jane@example")!.email).toBeNull();
  });
  it("escapes LIKE wildcards", () => {
    expect(parseQuery("50%_off")!.like).toBe("%50\\%\\_off%");
  });
  it("caps very long input", () => {
    expect(parseQuery("x".repeat(500))!.raw.length).toBe(80);
  });
});

describe("emailFingerprint", () => {
  it("matches the fingerprint the order sync stores", () => {
    expect(emailFingerprint(" Jane@Example.com")).toBe(hashEmail("jane@example.com"));
  });
});

describe("productHref", () => {
  it("prefers the catalogue product, then SKU, then title", () => {
    expect(productHref({ productId: "123", sku: "SY-1" })).toBe("/products/123?sku=SY-1");
    expect(productHref({ sku: "SY 1/2" })).toBe("/products/sku?sku=SY%201%2F2");
    expect(productHref({ title: "Gift card" })).toBe("/products/item?title=Gift%20card");
  });
});

describe("several words and ranking", () => {
  it("splits a search into words, in any order", () => {
    expect(searchWords("custom pack")).toEqual(["custom", "pack"]);
    expect(searchWords("Pack")).toEqual(["pack"]);
  });
  it("scores a title that starts with the term above one that only holds every word", () => {
    expect(titleScore("Custom Pouch", "custom")).toBe(3);
    expect(titleScore("Flavors to Custom Pack", "custom")).toBe(3);
    expect(titleScore("Pack, Custom", "custom pack")).toBe(2);
    expect(titleScore("Online Store", "custom")).toBe(1);
    expect(titleScore("Online Store", "online store")).toBe(4);
  });
});
