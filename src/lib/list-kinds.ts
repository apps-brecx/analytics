// The kinds of record a saved list can hold, and the words for each. Safe to use in the browser (no database).

export const LIST_KINDS = ["order", "customer", "product", "ad", "visitor", "session"] as const;
export type ListKind = (typeof LIST_KINDS)[number];

/** Words for each kind: one item, many items, and the heading used on cards and menus. */
export const KIND: Record<ListKind, { one: string; many: string; label: string }> = {
  order: { one: "order", many: "orders", label: "Orders" },
  customer: { one: "customer", many: "customers", label: "Customers" },
  product: { one: "product", many: "products", label: "Products" },
  ad: { one: "ad", many: "ads", label: "Ads" },
  visitor: { one: "visitor", many: "visitors", label: "Visitors" },
  session: { one: "recording", many: "recordings", label: "Recordings" },
};

export const isKind = (v: unknown): v is ListKind => typeof v === "string" && (LIST_KINDS as readonly string[]).includes(v);
export const kindWord = (k: ListKind, n: number) => `${n.toLocaleString()} ${n === 1 ? KIND[k].one : KIND[k].many}`;
