import { describe, expect, it } from "vitest";
import { amount, labelsOf, matchKeys, shapeOf } from "./veeqo";
import { hubLabelUpdate } from "./inventoryHub";

const order = (over: Record<string, unknown> = {}) => ({
  id: 9001, number: "#48213", status: "shipped", created_at: "2026-11-02T14:00:00.000Z", shipped_at: "2026-11-03T16:00:00.000Z",
  channel: { id: 7, name: "Syruvia Shopify", type_code: "shopify" },
  customer: { email: "someone@example.com", full_name: "A Person" },
  allocations: [
    { id: 11, shipment: { id: 501, created_at: "2026-11-03T15:59:00.000Z", carrier: { name: "USPS" }, service_name: "Ground Advantage",
      tracking_number: { tracking_number: "9400100000000000000000" }, outbound_label_charges: { unit: "USD", value: 7.43 } } },
  ],
  ...over,
});

describe("Veeqo labels", () => {
  it("reads one priced label from a shipped order", () => {
    const [l, ...rest] = labelsOf(order());
    expect(rest).toHaveLength(0);
    expect(l).toMatchObject({ id: "501", veeqoOrderId: "9001", orderNumber: "#48213", cost: 7.43, currency: "USD", carrier: "USPS", service: "Ground Advantage", tracking: "9400100000000000000000", channelType: "shopify" });
    expect(l.shippedAt?.toISOString()).toBe("2026-11-03T15:59:00.000Z");
  });
  it("gives one label per shipped allocation and skips allocations without a shipment", () => {
    const o = order({ allocations: [
      { id: 1, shipment: { id: 1, outbound_label_charges: { unit: "USD", value: "5.10" } } },
      { id: 2, shipment: null },
      { id: 3, shipment: { id: 3, outbound_label_charges: { unit: "USD", value: 8.9 } } },
    ] });
    expect(labelsOf(o).map((l) => l.cost)).toEqual([5.1, 8.9]);
  });
  it("keeps a label with no price as null, not zero", () => {
    expect(labelsOf(order({ allocations: [{ id: 1, shipment: { id: 5, outbound_label_charges: null } }] }))[0].cost).toBeNull();
    expect(labelsOf(order({ allocations: [{ id: 1, shipment: { id: 5 } }] }))[0].cost).toBeNull();
  });
  it("returns nothing for an order that has not shipped", () => {
    expect(labelsOf(order({ allocations: [] }))).toEqual([]);
    expect(labelsOf(order({ allocations: undefined }))).toEqual([]);
  });
  it("parses amounts without ever producing NaN", () => {
    expect(amount("12.345")).toBe(12.35);
    expect(amount("$1,204.50")).toBe(1204.5);
    expect(amount(0)).toBe(0);
    expect(amount("")).toBeNull();
    expect(amount("n/a")).toBeNull();
    expect(amount(null)).toBeNull();
  });
});

describe("matching a Veeqo order to a Shopify order", () => {
  it("offers the number with and without the #", () => {
    expect(matchKeys(order())).toEqual(["#48213", "48213"]);
    expect(matchKeys(order({ number: "48213" }))).toEqual(["48213", "#48213"]);
  });
  it("does not match orders of other channels by number", () => {
    expect(matchKeys(order({ number: "48213", channel: { name: "Amazon US", type_code: "amazon" } }))).toEqual([]);
  });
  it("still tries when Veeqo names no channel", () => {
    expect(matchKeys(order({ channel: null }))).toContain("#48213");
  });
});

describe("the structure sample", () => {
  it("shows money and status values but never personal details", () => {
    const s = JSON.stringify(shapeOf(order()));
    expect(s).toContain("7.43");
    expect(s).toContain("shipped");
    expect(s).not.toContain("someone@example.com");
    expect(s).not.toContain("A Person");
    expect(s).not.toContain("9400100000000000000000");
  });
});

describe("Inventory Hub's label cost beside Veeqo's", () => {
  it("fills both columns when Veeqo has given nothing", () => {
    expect(hubLabelUpdate({ shippingCost: null, shippingSource: null, hubShippingCost: null }, 6.2, "veeqo")).toEqual({ hubShippingCost: 6.2, shippingCost: 6.2, shippingSource: "veeqo" });
  });
  it("never overwrites a cost read from Veeqo directly", () => {
    expect(hubLabelUpdate({ shippingCost: 7.43, shippingSource: "veeqo_api", hubShippingCost: null }, 6.2, "veeqo")).toEqual({ hubShippingCost: 6.2 });
  });
  it("writes nothing when nothing changed", () => {
    expect(hubLabelUpdate({ shippingCost: 6.2, shippingSource: "veeqo", hubShippingCost: 6.2 }, 6.2, "veeqo")).toBeNull();
    expect(hubLabelUpdate({ shippingCost: 7.43, shippingSource: "veeqo_api", hubShippingCost: 6.2 }, 6.2, "veeqo")).toBeNull();
  });
  it("replaces an estimate from the shipping rule", () => {
    expect(hubLabelUpdate({ shippingCost: 5.6, shippingSource: "rule", hubShippingCost: null }, 6.2, "veeqo")).toMatchObject({ shippingCost: 6.2, shippingSource: "veeqo" });
  });
});
