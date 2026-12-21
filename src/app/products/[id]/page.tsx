import { safeDecode } from "@/lib/clean";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back/BackLink";
import { Shell } from "@/components/Shell";
import { AddToList } from "@/components/lists/AddToList";
import { ProductRecord, PRODUCT_TABS, type ProductTab, type ProductView } from "@/components/products/ProductRecord";
import { ownerState } from "@/lib/connect/owner";
import { getFilters, qs } from "@/lib/filters";
import { productDetail, type ProductKey } from "@/lib/records";
import { ordersForPage } from "@/lib/orders-page";
import { storeAgg } from "@/lib/metrics";
import { eachDay, fmtRange } from "@/lib/days";
import { orderFacts } from "@/lib/product-orders";
import { productCustomers, productEconomics, productMix, productTopCustomers, productTrend } from "@/lib/product-insights";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function ProductPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const f = await getFilters(searchParams);
  const id = safeDecode(params.id);
  const sku = one(searchParams.sku).slice(0, 120), title = one(searchParams.title).slice(0, 300);
  const tab: ProductTab = PRODUCT_TABS.some(([k]) => k === one(searchParams.tab)) ? (one(searchParams.tab) as ProductTab) : "overview";
  const key: ProductKey | null = id === "sku" ? (sku ? { sku } : null) : id === "item" ? (title ? { title } : null) : /^[A-Za-z0-9_-]{1,40}$/.test(id) ? { productId: id } : null;
  if (!key) notFound();
  const [d, { isOwner }] = await Promise.all([productDetail(key, f.range, f.channels), ownerState()]);
  if (!d) notFound();

  // Each tab reads only what it shows; the headline numbers need the sales side and the 6-month repeat rate.
  // Orders with it: every tab's Orders tile, the Overview's latest orders and the Orders tab.
  const ORDERS_LIMIT = 4000;
  const [econ, prevEcon, customers, mix, trend, top, orders, prevOrders, store, prevStore] = await Promise.all([
    productEconomics(key, f.range, f.model, f.window),
    f.compareRange ? productEconomics(key, f.compareRange, f.model, f.window) : null,
    productCustomers(key, f.channels, d.title),
    tab === "overview" || tab === "customers" ? productMix(key, f.range, f.channels) : null,
    tab === "profit" ? productTrend(key, f.channels) : [],
    tab === "customers" && isOwner ? productTopCustomers(key, f.channels) : [],
    ordersForPage(f.range, f.channels, f.model, f.window, isOwner, { product: key, limit: ORDERS_LIMIT }),
    f.compareRange ? ordersForPage(f.compareRange, f.channels, f.model, f.window, false, { product: key, limit: ORDERS_LIMIT }) : null,
    tab === "orders" ? storeAgg(f.range, f.channels) : null,
    tab === "orders" && f.compareRange ? storeAgg(f.compareRange, f.channels) : null,
  ]);

  const p = d.product;
  const view: ProductView = {
    title: d.title,
    product: p ? { id: p.id, status: p.status, productType: p.productType, imageUrl: p.imageUrl, handle: p.handle, vendor: p.vendor } : null,
    // Variants in the catalogue, then anything else that sold under this product (old or renamed SKUs).
    variants: [
      ...(p?.variants ?? []).map((v) => ({ sku: v.sku, name: v.title && v.title !== "Default Title" ? v.title : null, price: v.price == null ? null : Number(v.price), stock: v.inventory, live: true })),
      ...d.bySku.filter((r) => !p?.variants.some((v) => (v.sku ?? "").toLowerCase() === (r.sku ?? "").toLowerCase())).map((r) => ({ sku: r.sku, name: r.variant, price: null, stock: null, live: false })),
    ],
    costNow: Object.fromEntries(d.costNow),
    costs: d.costs.map((c) => ({ sku: c.sku, from: c.from.toISOString(), cost: c.cost, source: c.source })),
    range: f.range, selected: f.channels,
    econ, prevEcon, customers,
    mix: mix ?? { units: 0, newUnits: 0, discUnits: 0, discAmount: 0, grossAmount: 0, codes: [] },
    trend, top: isOwner ? top : null,
    series: d.series,
    lifetime: { units: d.lifetime.units, revenue: d.lifetime.revenue, first: d.lifetime.first ? d.lifetime.first.toISOString() : null },
    together: d.together,
    recent: isOwner ? d.recent.map((o) => ({ ...o, processedAt: o.processedAt.toISOString() })) : null,
    web: d.web,
    stock: p?.variants.some((v) => v.inventory != null) ? p.variants.reduce((a, v) => a + (v.inventory ?? 0), 0) : null,
    highlightSku: sku || null,
    orders: {
      rows: orders.rows, capped: orders.capped, prev: prevOrders ? orderFacts(prevOrders.rows) : null,
      storeOrders: store?.orders ?? null, prevStoreOrders: prevStore?.orders ?? null,
      days: eachDay(f.range.from, f.range.to), keep: qs(f), prevLabel: f.compareRange ? fmtRange(f.compareRange) : null,
    },
  };
  const base = `/products/${encodeURIComponent(id)}`;
  const extra = { sku: sku || null, title: title || null };
  const tabHref = Object.fromEntries(PRODUCT_TABS.map(([k]) => [k, `${base}${qs(f, { ...extra, tab: k === "overview" ? null : k })}`])) as Record<ProductTab, string>;

  return (
    <Shell path="/products" sp={searchParams}>
      <ProductRecord d={view} tab={tab} tabHref={tabHref} productsHref={`/products${qs(f, {})}`} isOwner={isOwner} actions={p && <AddToList kind="product" id={p.id} small />} back={<BackLink parent={["Products", `/products${qs(f, {})}`]} here={view.title} />} />
    </Shell>
  );
}
