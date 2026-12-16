import { describe, expect, it } from "vitest";
import { checkoutToken, shopifyAdminUrl, storeHandle } from "./shopify-checkouts";

describe("Shopify checkout links", () => {
  it("reads the checkout token from checkout and recovery addresses", () => {
    expect(checkoutToken("/checkouts/cn/hWNKMXOVnrxEQfgFBTI9znGs/en-us")).toBe("hWNKMXOVnrxEQfgFBTI9znGs");
    expect(checkoutToken("https://syruvia.com/86111060252/checkouts/ac/hWNKMXOVnrxEQfgFBTI9znGs/recover?key=a7")).toBe("hWNKMXOVnrxEQfgFBTI9znGs");
    expect(checkoutToken("/products/blue")).toBeNull();
    expect(checkoutToken(null)).toBeNull();
  });
  it("builds admin links", () => {
    expect(storeHandle("1afd15-57.myshopify.com")).toBe("1afd15-57");
    expect(shopifyAdminUrl("checkouts", "44020680032540")).toMatch(/^https:\/\/admin\.shopify\.com\/store\/[^/]+\/checkouts\/44020680032540$/);
    expect(shopifyAdminUrl("customers", "gid://shopify/Customer/10692268917020")).toMatch(/\/customers\/10692268917020$/);
  });
});
