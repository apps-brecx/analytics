import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/order.json";
import { mapOrder, type ShopifyOrder } from "./shopify";

describe("mapOrder", () => {
  const m = mapOrder(fixture as unknown as ShopifyOrder);
  it("splits product discount from free-shipping discount", () => {
    // 31.18 gross, 10.00 line discount, 4.95 shipping fully discounted -> total 21.18
    expect(m.order.grossSales).toBe(31.18);
    expect(m.order.discounts).toBe(10);
    expect(m.order.netSales).toBe(21.18);
    expect(m.order.shippingCharged).toBe(0);
    expect(m.order.totalSales).toBe(21.18);
  });
  it("keeps channel, fees, visitor and order index", () => {
    expect(m.order.channelKey).toBe("online_store");
    expect(m.order.paymentFees).toBe(1.04);
    expect(m.order.visitorId).toBe("v-123");
    expect(m.order.isFirstOrder).toBe(false);
    expect(m.lines[0].sku).toBe("SY-SF-Custom-6-Pack");
  });
});
