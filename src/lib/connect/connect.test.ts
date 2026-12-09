import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { open, seal } from "./crypto";
import { shopifyHmacOk } from "./providers";

describe("sealed secrets", () => {
  it("round-trips and hides the value", () => {
    const s = seal(JSON.stringify({ accessToken: "abc123" }));
    expect(s).not.toContain("abc123");
    expect(JSON.parse(open(s)).accessToken).toBe("abc123");
  });
  it("rejects tampering", () => {
    const s = seal("hello");
    const parts = s.split(".");
    parts[3] = Buffer.from("jello").toString("base64url");
    expect(() => open(parts.join("."))).toThrow();
  });
});

describe("Shopify callback signature", () => {
  const secret = "shhh";
  const make = (p: Record<string, string>) => {
    const msg = Object.keys(p).sort().map((k) => `${k}=${p[k]}`).join("&");
    return new URLSearchParams({ ...p, hmac: createHmac("sha256", secret).update(msg).digest("hex") });
  };
  it("accepts Shopify's signature", () => {
    expect(shopifyHmacOk(make({ code: "c1", shop: "syruvia.myshopify.com", state: "s", timestamp: "1700000000" }), secret)).toBe(true);
  });
  it("rejects a changed param or wrong secret", () => {
    const q = make({ code: "c1", shop: "syruvia.myshopify.com", state: "s", timestamp: "1700000000" });
    expect(shopifyHmacOk(q, "other")).toBe(false);
    q.set("shop", "evil.myshopify.com");
    expect(shopifyHmacOk(q, secret)).toBe(false);
  });
});
