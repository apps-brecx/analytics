import { describe, expect, it } from "vitest";
import { orderIdOf } from "./webhooks";

describe("orderIdOf", () => {
  it("reads the order id for each topic we subscribe to", () => {
    expect(orderIdOf("orders/create", { id: 9000000000001 })).toBe("9000000000001");
    expect(orderIdOf("orders/updated", { id: "9000000000001" })).toBe("9000000000001");
    expect(orderIdOf("orders/delete", { id: 12 })).toBe("12");
    expect(orderIdOf("orders/edited", { order_edit: { id: 5, order_id: 9000000000002 } })).toBe("9000000000002");
    expect(orderIdOf("refunds/create", { id: 7001, order_id: 9000000000003 })).toBe("9000000000003");
    expect(orderIdOf("order_transactions/create", { id: 77, order_id: 9000000000004 })).toBe("9000000000004");
  });
  it("ignores topics and bodies it doesn't understand", () => {
    expect(orderIdOf("products/update", { id: 1 })).toBeNull();
    expect(orderIdOf("orders/create", {})).toBeNull();
    expect(orderIdOf("orders/create", { id: "1; drop table" })).toBeNull();
    expect(orderIdOf("orders/edited", {})).toBeNull();
  });
});
