import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/order.json";
import { mapAgreements, mapOrder, mapSaleLines, type ShopifyAgreement, type ShopifyOrder } from "./shopify";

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

// Shapes taken from real orders whose figures were compared one by one with Shopify's own sales report.
describe("mapAgreements", () => {
  const m = (v: number) => ({ shopMoney: { amount: v.toFixed(2) } });
  const sale = (lineType: string, actionType: string, total: number, discount = 0, tax = 0, quantity: number | null = 1) =>
    ({ lineType, actionType, quantity, totalAmount: m(total), totalDiscountAmountBeforeTaxes: m(discount), totalTaxAmount: m(tax) });
  const agreement = (id: number, reason: string, happenedAt: string, nodes: ReturnType<typeof sale>[]): ShopifyAgreement =>
    ({ id: `gid://shopify/SalesAgreement/${id}`, reason, happenedAt, sales: { nodes } });

  it("reads a discounted, taxed order the way Shopify reports it", () => {
    // 93.89 gross, 25.14 discount, 2.05 tax, 70.80 paid
    const [e] = mapAgreements([agreement(1, "ORDER", "2026-11-03T15:00:00Z", [sale("PRODUCT", "ORDER", 41.3, 15.08, 1.23, 2), sale("PRODUCT", "ORDER", 29.5, 10.06, 0.82, 1)])]);
    expect(e).toMatchObject({ id: "1", kind: "order", counted: true, gross: 93.89, discounts: 25.14, taxes: 2.05, returns: 0, shipping: 0, units: 3 });
    expect(Math.round((e.gross - e.discounts + e.taxes) * 100)).toBe(7080);
  });
  it("takes tax out of prices that include it", () => {
    const [e] = mapAgreements([agreement(2, "ORDER", "2026-06-02T15:00:00Z", [sale("PRODUCT", "ORDER", 25.96, 0, 1.69)])]);
    expect(e).toMatchObject({ gross: 24.27, taxes: 1.69, discounts: 0 });
  });
  it("dates a refund on the refund day, with the shipping refund and refund adjustments", () => {
    const [order, refund, adj] = mapAgreements([
      agreement(3, "ORDER", "2026-06-10T15:00:00Z", [sale("PRODUCT", "ORDER", 27.6, 0, 0, 2), sale("SHIPPING", "ORDER", 4.95, 0, 0, null)]),
      agreement(4, "REFUND", "2026-06-20T15:00:00Z", [sale("PRODUCT", "RETURN", -13.8, 0, 0, -1), sale("SHIPPING", "RETURN", -4.95, 0, 0, null)]),
      agreement(5, "REFUND", "2026-07-01T15:00:00Z", [sale("ADJUSTMENT", "RETURN", -10.56, 0, 0, null), sale("ADJUSTMENT", "RETURN", -1.76, 0, 0, null)]),
    ]);
    expect(order).toMatchObject({ kind: "order", counted: true, gross: 27.6, shipping: 4.95, returns: 0, units: 2 });
    expect(refund).toMatchObject({ kind: "refund", counted: false, gross: 0, returns: 13.8, shipping: -4.95, units: 0 });
    expect(refund.happenedAt.toISOString()).toBe("2026-06-20T15:00:00.000Z");
    expect(adj).toMatchObject({ kind: "refund", returns: 12.32 });
  });
  it("leaves gift cards out of sales and out of the order count", () => {
    const [e] = mapAgreements([agreement(6, "ORDER", "2026-06-17T15:00:00Z", [sale("GIFT_CARD", "ORDER", 60)])]);
    expect(e).toMatchObject({ counted: false, gross: 0, discounts: 0, giftCards: 60, units: 0 });
  });
  it("puts an order edit on the day of the edit without counting a second order", () => {
    const [, e] = mapAgreements([
      agreement(7, "ORDER", "2026-06-09T15:00:00Z", [sale("PRODUCT", "ORDER", 20)]),
      agreement(8, "ORDER_EDIT", "2026-06-11T15:00:00Z", [sale("PRODUCT", "ORDER", 15.92)]),
    ]);
    expect(e).toMatchObject({ kind: "edit", counted: false, gross: 15.92, units: 1 });
  });
});

describe("mapOrder with a sales ledger", () => {
  it("takes the order's totals from the ledger", () => {
    const o = { ...(fixture as unknown as ShopifyOrder), agreements: { nodes: [
      { id: "gid://shopify/SalesAgreement/9", reason: "ORDER", happenedAt: "2026-06-10T15:00:00Z", sales: { nodes: [
        { lineType: "PRODUCT", actionType: "ORDER", quantity: 2, totalAmount: { shopMoney: { amount: "21.18" } }, totalDiscountAmountBeforeTaxes: { shopMoney: { amount: "10.00" } }, totalTaxAmount: { shopMoney: { amount: "0.00" } } },
      ] } },
      { id: "gid://shopify/SalesAgreement/10", reason: "REFUND", happenedAt: "2026-06-12T15:00:00Z", sales: { nodes: [
        { lineType: "PRODUCT", actionType: "RETURN", quantity: -1, totalAmount: { shopMoney: { amount: "-10.59" } }, totalDiscountAmountBeforeTaxes: { shopMoney: { amount: "0.00" } }, totalTaxAmount: { shopMoney: { amount: "0.00" } } },
      ] } },
    ] } } as ShopifyOrder;
    const r = mapOrder(o);
    expect(r.order).toMatchObject({ grossSales: 31.18, discounts: 10, returns: 10.59, netSales: 10.59, totalSales: 10.59 });
    expect(r.sales.map((e) => e.kind)).toEqual(["order", "refund"]);
  });
});

describe("mapSaleLines", () => {
  const m = (v: number) => ({ shopMoney: { amount: v.toFixed(2) } });
  it("gives each product line its sale and its return on the refund day", () => {
    const rows = mapSaleLines([
      { id: "gid://shopify/SalesAgreement/1", reason: "ORDER", happenedAt: "2026-12-14T14:35:22Z", sales: { nodes: [
        { id: "gid://shopify/Sale/11", lineItem: { id: "gid://shopify/LineItem/77" }, lineType: "PRODUCT", actionType: "ORDER", quantity: 1, totalAmount: m(7.99), totalDiscountAmountBeforeTaxes: m(5), totalTaxAmount: m(0) },
        { id: "gid://shopify/Sale/12", lineType: "SHIPPING", actionType: "ORDER", quantity: null, totalAmount: m(4.95), totalDiscountAmountBeforeTaxes: m(0), totalTaxAmount: m(0) },
      ] } },
      { id: "gid://shopify/SalesAgreement/2", reason: "REFUND", happenedAt: "2026-12-14T16:18:42Z", sales: { nodes: [
        { id: "gid://shopify/Sale/21", lineItem: { id: "gid://shopify/LineItem/77" }, lineType: "PRODUCT", actionType: "RETURN", quantity: -1, totalAmount: m(-7.99), totalDiscountAmountBeforeTaxes: m(-5), totalTaxAmount: m(0) },
        { id: "gid://shopify/Sale/22", lineType: "ADJUSTMENT", actionType: "RETURN", quantity: null, totalAmount: m(12.94), totalDiscountAmountBeforeTaxes: m(0), totalTaxAmount: m(0) },
      ] } },
    ] as ShopifyAgreement[]);
    expect(rows).toEqual([
      { id: "11", lineId: "77", happenedAt: new Date("2026-12-14T14:35:22Z"), kind: "order", quantity: 1, gross: 12.99, discounts: 5, returns: 0 },
      { id: "21", lineId: "77", happenedAt: new Date("2026-12-14T16:18:42Z"), kind: "refund", quantity: -1, gross: 0, discounts: 0, returns: 7.99 },
    ]);
  });
});
