import { describe, expect, it } from "vitest";
import { NO_FILTER, SALE, boughtWith, breakdown, timeBand, unitsSold, filterOrders, inFocus, productKey, promoOptions, totals, type OrderLine, type OrderRow } from "./order-list";

const line = (title: string, qty: number, price: number, paid: number, promos: string[] = [], compareAt: number | null = null): OrderLine =>
  ({ key: `${title}-${qty}-${paid}`, productId: title.length.toString(), title, variant: null, qty, price, paid, compareAt, promos });
const order = (id: string, lines: OrderLine[], extra: Partial<OrderRow> = {}): OrderRow => {
  const gross = lines.reduce((a, l) => a + l.price * l.qty, 0), net = lines.reduce((a, l) => a + l.paid, 0);
  return { id, name: `#${id}`, at: "2026-12-16T17:00:00Z", channel: "online_store", channelName: "Online Store", customerId: `c${id}`, customerName: null, nth: 1, isNew: true, state: "NY",
    source: "email", sourceLabel: "Email", gross, discounts: gross - net, net, shipping: 0, taxes: 0, total: net, units: lines.reduce((a, l) => a + l.qty, 0), orderPromos: [], lines, ...extra };
};

const holiday = line("Holiday Gingerbread Syrup", 2, 4.99, 9.98, [], 12.99);
const rows = [
  order("1", [holiday, line("Cookie Butter Coffee Syrup", 1, 12.99, 7.99, ["$7.99 Unlocked"])]),
  order("2", [line("Holiday Gingerbread Syrup", 1, 4.99, 4.99, [], 12.99)], { isNew: false, nth: 3, source: "meta_paid" }),
  order("3", [line("Cookie Butter Coffee Syrup", 2, 12.99, 15.98, ["$7.99 Unlocked"]), line("Syrup Pump", 1, 1.99, 1.99)], { orderPromos: ["Custom Pack Free Shipping"] }),
];

describe("orders page sums", () => {
  it("marks lines sold below their compare-at price as on sale", () => {
    expect(inFocus(holiday, { products: [], promos: [SALE] })).toBe(true);
    expect(inFocus(rows[0].lines[1], { products: [], promos: [SALE] })).toBe(false);
  });

  it("splits orders with the picked products into only-these and also-other", () => {
    const bw = boughtWith(rows, { products: [productKey(holiday)], promos: [] })!;
    expect(bw).toMatchObject({ orders: 2, focusUnits: 3, focusSales: 14.97, withOther: 1, onlyFocus: 1, otherUnits: 1, otherSales: 7.99 });
    expect(bw.others).toEqual([{ key: "cookie butter coffee syrup", productId: "26", title: "Cookie Butter Coffee Syrup", orders: 1, units: 1, sales: 7.99 }]);
  });

  it("filters by promotion, customer type, source and whole-order discounts", () => {
    expect(filterOrders(rows, { ...NO_FILTER, promos: ["$7.99 Unlocked"] }).map((o) => o.id)).toEqual(["1", "3"]);
    expect(filterOrders(rows, { ...NO_FILTER, who: "returning" }).map((o) => o.id)).toEqual(["2"]);
    expect(filterOrders(rows, { ...NO_FILTER, sources: ["meta_paid"] }).map((o) => o.id)).toEqual(["2"]);
    expect(filterOrders(rows, { ...NO_FILTER, promos: ["Custom Pack Free Shipping"] }).map((o) => o.id)).toEqual(["3"]);
    expect(filterOrders(rows, { ...NO_FILTER, q: "#2" }).map((o) => o.id)).toEqual(["2"]);
    expect(filterOrders(rows, { ...NO_FILTER, q: "pump" }).map((o) => o.id)).toEqual(["3"]);
  });

  it("totals count new customers once and only real customers", () => {
    const t = totals([...rows, order("4", [line("Pump", 1, 1.99, 1.99)], { customerId: null })]);
    expect(t).toMatchObject({ orders: 4, newCustomers: 2, units: 8 });
  });

  it("lists promotions with sale price and automatic discounts before codes", () => {
    const p = promoOptions([...rows, order("5", [line("X", 1, 10, 7, ["SAVE30"])])], new Set(["SAVE30"]));
    expect(p.map((x) => x.name)).toEqual([SALE, "$7.99 Unlocked", "Custom Pack Free Shipping", "SAVE30"]);
  });

  it("breakdowns add up to the matching orders and keep every row when their own row is picked", () => {
    const src = breakdown(rows, NO_FILTER, "source");
    expect(src.base).toBe(3);
    expect(src.rows.map((r) => [r.key, r.orders, r.sales])).toEqual([["email", 2, 35.94], ["meta_paid", 1, 4.99]]);
    // Picking Meta still lists Email in the source table, but the other tables follow the pick.
    const f = { ...NO_FILTER, sources: ["meta_paid"] };
    expect(breakdown(rows, f, "source").rows.length).toBe(2);
    const nth = breakdown(rows, f, "nth");
    expect(nth.base).toBe(1);
    expect(nth.rows.find((r) => r.key === "3")?.orders).toBe(1);
    const items = breakdown(rows, NO_FILTER, "items");
    expect(items.rows.reduce((a, r) => a + r.orders, 0)).toBe(3);
    expect(items.rows.find((r) => r.key === "3")?.orders).toBe(2);
    expect(filterOrders(rows, { ...NO_FILTER, items: "3" }).map((o) => o.id)).toEqual(["1", "3"]);
    const val = breakdown(rows, NO_FILTER, "value");
    expect(val.rows.find((r) => r.key === "lt25")?.orders).toBe(3);
  });

  it("product breakdown counts an order once per product and its own line sales", () => {
    const p = breakdown(rows, NO_FILTER, "product");
    expect(p.rows.map((r) => [r.key, r.orders, r.units, r.sales])).toEqual([
      ["cookie butter coffee syrup", 2, 3, 23.97], ["holiday gingerbread syrup", 2, 3, 14.97], ["syrup pump", 1, 1, 1.99],
    ]);
    // Ledger units win over ordered quantity (an edit added a unit; a return in these dates took one off).
    const edited = [order("9", [{ ...line("Syrup Pump", 1, 1.99, 1.99), sold: 2, net: 3.98 }, { ...line("Holiday Gingerbread Syrup", 1, 4.99, 4.99), sold: 0, net: 0 }])];
    expect(breakdown(edited, NO_FILTER, "product").rows.map((r) => [r.key, r.units, r.sales])).toEqual([["syrup pump", 2, 3.98]]);
    expect(unitsSold(edited)).toBe(2);
  });

  it("time of day uses store time", () => {
    expect(timeBand("2026-12-16T17:00:00Z")).toBe("12"); // noon ET
    expect(timeBand("2026-12-17T04:30:00Z")).toBe("23"); // 11:30pm ET
    expect(timeBand("2026-12-16T05:10:00Z")).toBe("0"); // 12:10am ET
  });
});

