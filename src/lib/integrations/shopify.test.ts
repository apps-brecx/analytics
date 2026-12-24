import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/order.json";
import { faireFees, mapAgreements, mapOrder, mapSaleLines, type ShopifyAgreement, type ShopifyOrder } from "./shopify";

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
  it("costs only units that left stock", () => {
    const base = fixture as unknown as ShopifyOrder;
    const line = (id: string, quantity: number, currentQuantity: number) => ({ ...base.lineItems.nodes[0], id: `gid://shopify/LineItem/${id}`, sku: `S${id}`, quantity, currentQuantity });
    const o = {
      ...base,
      lineItems: { nodes: [line("1", 1, 0), line("2", 2, 1), line("3", 3, 3), { ...line("4", 1, 1), currentQuantity: undefined }] },
      refunds: [{ id: "gid://shopify/Refund/1", createdAt: "2026-12-14T12:00:00Z", totalRefundedSet: { shopMoney: { amount: "0" } }, refundLineItems: { nodes: [
        // line 1 refunded before it shipped: no cost
        { quantity: 1, restockType: "CANCEL", lineItem: { id: "gid://shopify/LineItem/1" }, subtotalSet: { shopMoney: { amount: "7.99" } } },
        // line 2: one of two refunded without restock (kept by the customer): both carry a cost
        { quantity: 1, restockType: "NO_RESTOCK", lineItem: { id: "gid://shopify/LineItem/2" }, subtotalSet: { shopMoney: { amount: "5" } } },
      ] } }],
    } as ShopifyOrder;
    const q = Object.fromEntries(mapOrder(o).lines.map((l) => [l.sku, l.costQuantity]));
    expect(q).toEqual({ S1: 0, S2: 2, S3: 3, S4: 1 });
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
  it("does not count a second, empty ORDER agreement as another order", () => {
    // Facebook & Instagram orders can carry a second ORDER agreement whose product line has no quantity and no money.
    const [first, second] = mapAgreements([
      agreement(7, "ORDER", "2025-05-03T19:43:46Z", [sale("PRODUCT", "ORDER", 4.9, 2.09, 0, 1), sale("SHIPPING", "ORDER", 3.99, 0, 0, null)]),
      agreement(8, "ORDER", "2025-05-03T19:45:44Z", [sale("PRODUCT", "ORDER", 0, 0, 0, 0)]),
    ]);
    expect(first).toMatchObject({ counted: true, gross: 6.99, units: 1 });
    expect(second).toMatchObject({ counted: false, gross: 0, units: 0 });
    // A free order (no money, real items) still counts.
    const [free] = mapAgreements([agreement(9, "ORDER", "2025-05-09T23:15:32Z", [sale("PRODUCT", "ORDER", 0, 0, 0, 2)])]);
    expect(free).toMatchObject({ counted: true, units: 2 });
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

// Order #1540085109186 as Shopify returned it on 2026-12-14: $12.94 captured, then a refund of the whole
// order recorded while the money was still pending (Shopify offsets that with a +12.94 adjustment).
describe("orderPayments and the sales report agree on a pending refund", () => {
  const m = (amount: string) => ({ shopMoney: { amount } });
  const sale = (actionType: string, lineType: string, total: string, disc = "0", qty: number | null = null) =>
    ({ actionType, lineType, quantity: qty, totalAmount: m(total), totalDiscountAmountBeforeTaxes: m(disc), totalTaxAmount: m("0") });
  const order = {
    id: "gid://shopify/Order/7801779978524", legacyResourceId: "7801779978524", name: "#1540085109186",
    createdAt: "2026-12-14T14:35:27Z", processedAt: "2026-12-14T14:35:22Z", cancelledAt: null, test: false, sourceName: "web",
    tags: [], discountCodes: [], taxesIncluded: false, displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLMENT_NOT_REQUIRED",
    customAttributes: [], totalDiscountsSet: m("5.0"), totalShippingPriceSet: m("4.95"), totalTaxSet: m("0.0"), totalPriceSet: m("12.94"),
    totalReceivedSet: m("12.94"), totalRefundedSet: m("0.0"), currentTotalPriceSet: m("0.0"),
    transactions: [
      { gateway: "shopify_payments", kind: "AUTHORIZATION", status: "SUCCESS", amountSet: m("14.03"), fees: [] },
      { gateway: "shopify_payments", kind: "CAPTURE", status: "SUCCESS", amountSet: m("12.94"), fees: [{ amount: { amount: "0.68" } }] },
      { gateway: "shopify_payments", kind: "REFUND", status: "PENDING", amountSet: m("12.94"), fees: [] },
    ],
    refunds: [{ id: "gid://shopify/Refund/1040445866268", createdAt: "2026-12-14T16:18:42Z", totalRefundedSet: m("0.0"), refundLineItems: { nodes: [{ quantity: 1, restockType: "CANCEL", subtotalSet: m("7.99") }] } }],
    lineItems: { nodes: [{ id: "gid://shopify/LineItem/18129532322076", sku: "SY-5900", title: "Pistachio Date Syrup", variantTitle: null, quantity: 1, isGiftCard: false,
      originalUnitPriceSet: m("12.99"), totalDiscountSet: m("5.0"), discountAllocations: [{ allocatedAmountSet: m("5.0") }], product: { legacyResourceId: "10903663542556" }, variant: { legacyResourceId: "54318466892060" } }] },
    agreements: { nodes: [
      { id: "gid://shopify/SalesAgreement/8236949209372", happenedAt: "2026-12-14T14:35:22Z", reason: "ORDER", sales: { nodes: [
        { ...sale("ORDER", "PRODUCT", "7.99", "5.0", 1), lineItem: { id: "gid://shopify/LineItem/18129532322076" } }, sale("ORDER", "SHIPPING", "4.95")] } },
      { id: "gid://shopify/SalesAgreement/8237177405724", happenedAt: "2026-12-14T16:18:42Z", reason: "REFUND", sales: { nodes: [
        { ...sale("RETURN", "PRODUCT", "-7.99", "-5.0", -1), lineItem: { id: "gid://shopify/LineItem/18129532322076" } }, sale("RETURN", "SHIPPING", "-4.95"), sale("RETURN", "ADJUSTMENT", "12.94")] } },
    ] },
  } as unknown as ShopifyOrder;

  it("reads paid, refunded and pending from Shopify's payments", () => {
    const o = mapOrder(order).order;
    expect(o).toMatchObject({ paidAmount: 12.94, refundedAmount: 0, refundPending: 12.94, currentTotal: 0 });
  });
  it("gives a sales-report total equal to paid less refunded", () => {
    const o = mapOrder(order).order;
    expect(o.totalSales).toBe(12.94);
    expect(o.returns).toBe(-4.95);
    expect(o.shippingCharged).toBe(0);
  });
});

describe("throttleWaitMs", () => {
  it("waits until the bucket holds the query's cost", async () => {
    const { throttleWaitMs } = await import("./shopify");
    // needs 500, has 100, refills 50/s -> 8 s, plus 1 s on the first try
    expect(throttleWaitMs({ requestedQueryCost: 500, throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 100, restoreRate: 50 } }, 0)).toBe(9000);
    // a cost above the bucket size never waits longer than a full refill (capped at 60 s)
    expect(throttleWaitMs({ requestedQueryCost: 5000, throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 0, restoreRate: 50 } }, 2)).toBe(23000);
    expect(throttleWaitMs(undefined, 1)).toBe(4000);
  });
  it("waits as long as Shopify says when a report query is refused, even with general points left", async () => {
    const { throttledWaitMs } = await import("./shopify");
    const cost = { requestedQueryCost: 1, throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 1999, restoreRate: 100 } };
    expect(throttledWaitMs([{ message: "Rate limited. Please retry later.", extensions: { code: "THROTTLED", retryAfterSeconds: 47 } }], cost, 0)).toBe(47_000);
    expect(throttledWaitMs([{ message: "Throttled", extensions: { code: "THROTTLED" } }], cost, 0)).toBe(1000);
  });
});

describe("faireFees", () => {
  // Attributes exactly as a real Faire order carries them in Shopify (order #XAB8CCSFMB, 2026-12).
  const attrs = [
    { key: "Store name", value: "A store" },
    { key: "Faire commission", value: "-$23.50 (15.0% + $10.00 new customer fee)" },
    { key: "Faire payment processing fee", value: "-$2.46 (2.4% + $0.30)" },
  ];
  it("reads the commission and the processing fee as positive dollars", () => {
    expect(faireFees(attrs)).toEqual({ commission: 23.5, processing: 2.46 });
  });
  it("keeps a 0% commission (Faire Direct) as $0, not unknown", () => {
    expect(faireFees([{ key: "Faire commission", value: "-$0.00 (0.0%)" }])).toEqual({ commission: 0, processing: null });
  });
  it("reads amounts over $1,000", () => {
    expect(faireFees([{ key: "Faire commission", value: "-$1,234.56 (15.0%)" }]).commission).toBe(1234.56);
  });
  it("is null for orders that aren't from Faire", () => {
    expect(faireFees([{ key: "_sa_vid", value: "v-1" }])).toEqual({ commission: null, processing: null });
  });
  it("puts Faire's fees on the mapped order", () => {
    const o = { ...(fixture as unknown as ShopifyOrder), transactions: [], customAttributes: attrs };
    const m = mapOrder(o).order;
    expect(m.channelFees).toBe(23.5);
    expect(m.channelFeesSource).toBe("faire");
    expect(m.paymentFees).toBe(2.46);
  });
});

describe("discount names per line", () => {
  it("names each line's discounts by Shopify's application index and lists shipping discounts", async () => {
    const { linePromos, shipPromoNames } = await import("./shopify");
    const apps = [
      { index: 0, targetType: "LINE_ITEM", title: "$7.99 Unlocked" },
      { index: 1, targetType: "SHIPPING_LINE", title: "Custom Pack Free Shipping" },
      { index: 2, targetType: "LINE_ITEM", code: "PENNY15" },
    ];
    const m = (a: string) => ({ shopMoney: { amount: a } });
    expect(linePromos({ discountAllocations: [{ allocatedAmountSet: m("5.00"), discountApplication: { index: 0 } }, { allocatedAmountSet: m("0.80"), discountApplication: { index: 2 } }, { allocatedAmountSet: m("0"), discountApplication: { index: 1 } }] }, apps))
      .toEqual({ promos: ["$7.99 Unlocked", "PENNY15"], promoAmounts: [5, 0.8] });
    expect(shipPromoNames({ discountApplications: { nodes: apps } })).toEqual(["Custom Pack Free Shipping"]);
  });
});

describe("bundleParts", () => {
  it("reads the picked items of a Build a Bundle line in order, one per unit", async () => {
    const { bundleParts } = await import("./shopify");
    expect(bundleParts([
      { key: "Item 1", value: "Sugar Free Vanilla Coffee Syrup" }, { key: "_item_2", value: "48228606738716" },
      { key: "_item_sku_2", value: "F-SY-Mix-5505" }, { key: "_item_sku_10", value: "SY-2024" }, { key: "_item_sku_1", value: " F-SY-Mix-5536 " },
      { key: "_bundle", value: "byob" }, { key: "_item_sku_3", value: "" },
    ])).toEqual(["F-SY-Mix-5536", "F-SY-Mix-5505", "SY-2024"]);
    expect(bundleParts(undefined)).toEqual([]);
    expect(bundleParts([{ key: "_sa_vid", value: "x" }])).toEqual([]);
  });
});
