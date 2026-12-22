import { PageTitle } from "@/components/PageTitle";
// The product record page's body: headline numbers, then three tabs (Overview, Profit and pricing, Customers).
// Takes plain data only (no database calls), so the page and the preview render the same thing.
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { TrendChart } from "@/components/TrendChart";
import { Crumbs, Tag } from "@/components/search/Bits";
import { Tile } from "@/components/site/Bits";
import { vs } from "@/components/Card";
import { InfoTip } from "@/components/ui/InfoTip";
import { PriceSimulator, type SimItem } from "./PriceSimulator";
import { fmt } from "@/lib/format";
import { itemRates, perUnit, productLink, quickRead, sumEcon, usd, type ChannelUnit, type Customers, type EconRow, type PerUnit, type RangeMix } from "@/lib/product-math";
import type { TermKey } from "@/lib/glossary";
import type { OrderRow } from "@/lib/order-list";
import { orderFacts, type OrderFacts } from "@/lib/product-orders";
import { ProductOrders } from "./ProductOrders";
import { fmtRange } from "@/lib/days";

export type ProductTab = "overview" | "orders" | "profit" | "customers";
export const PRODUCT_TABS: [ProductTab, string][] = [["overview", "Overview"], ["orders", "Orders"], ["profit", "Profit and pricing"], ["customers", "Customers"]];

export type ProductView = {
  title: string;
  product: { id: string; status: string | null; productType: string | null; imageUrl: string | null; handle: string | null; vendor: string | null } | null;
  variants: { sku: string | null; name: string | null; price: number | null; stock: number | null; live: boolean }[];
  costNow: Record<string, number>;
  costs: { sku: string; from: string; cost: number; source: string }[];
  range: { from: string; to: string };
  selected: string[];
  econ: { rows: EconRow[]; adSpend: number; adShared: number };
  /** The same sales side for the comparison dates (header "vs"); null when there is no comparison. */
  prevEcon?: { rows: EconRow[]; adSpend: number; adShared: number } | null;
  customers: Customers | null;
  mix: RangeMix;
  trend: { month: string; units: number; netSales: number; cogs: number }[];
  /** null = this browser can't see shoppers */
  top: { id: string; name: string; orders: number; units: number; spent: number; last: string }[] | null;
  series: { day: string; units: number; revenue: number }[];
  lifetime: { units: number; revenue: number; first: string | null };
  together: { title: string; productId: string | null; sku: string | null; orders: number }[];
  recent: { id: string; name: string; processedAt: string; channelName: string; cancelled: boolean; qty: number; revenue: number }[] | null;
  web: { views: number; atc: number };
  stock: number | null;
  highlightSku: string | null;
  /** Every order with it in the header dates and sales channels (Orders tab), and the same figures for the comparison dates. */
  orders: { rows: OrderRow[]; capped: boolean; prev: OrderFacts | null; storeOrders: number | null; prevStoreOrders: number | null; days: string[]; keep: string; prevLabel?: string | null };
};

const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });
const dateShort = (iso: string) => dayFmt.format(new Date(iso));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pct0 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "–" : `${Math.round(v * 100)}%`);
const div = (a: number, b: number) => (b ? a / b : 0);

/** The repeat rate for the longest window with enough buyers (6 months when there is the history for it). */
function rebuyRate(c: Customers | null, k: "again" | "anyAgain" = "again") {
  for (const days of [180, 90, 60, 30]) {
    const x = c?.curve.find((y) => y.days === days);
    if (x && x.eligible >= 20) return { rate: x[k] / x.eligible, days };
  }
  return null;
}
const within = (days: number) => (days === 180 ? "within 6 months" : `within ${days} days`);

/** Channels where units are missing a cost, by name. */
function missingIn(rows: EconRow[], k: "noShipUnits" | "noFeeUnits" | "uncostedUnits") {
  const by = new Map<string, number>();
  for (const r of rows) if (r[k] > 0) by.set(r.channelName, (by.get(r.channelName) ?? 0) + r[k]);
  return [...by].sort((a, b) => b[1] - a[1]);
}

export function ProductRecord({ d, tab, tabHref, productsHref, isOwner, actions, back }: {
  d: ProductView; tab: ProductTab; tabHref: Record<ProductTab, string>; productsHref: string; isOwner: boolean; actions?: React.ReactNode; /** The page's back button; without one (the preview) a plain "Products" link. */ back?: React.ReactNode;
}) {
  const p = d.product;
  const sel = d.econ.rows.filter((r) => d.selected.includes(r.channelKey));
  const total = sumEcon(sel);
  // Shipping and payment fee as the item's own cost; a channel or SKU with few orders of its own uses the product's.
  const own = itemRates(total, itemRates(sumEcon(d.econ.rows)));
  const u = perUnit(total, own);
  // The headline figures for the comparison dates, worked out the same way (same per-item shipping and fee rates).
  const pTotal = d.prevEcon ? sumEcon(d.prevEcon.rows.filter((r) => d.selected.includes(r.channelKey))) : null;
  const pu = pTotal ? perUnit(pTotal, own) : null;
  // Every sales channel, for the channel table (and the quick read's channel comparison among the picked ones).
  const byCh = new Map<string, EconRow[]>();
  for (const r of d.econ.rows) byCh.set(r.channelKey, [...(byCh.get(r.channelKey) ?? []), r]);
  const channels: (ChannelUnit & { picked: boolean; e: ReturnType<typeof sumEcon> })[] = [...byCh].map(([k, rs]) => {
    const e = sumEcon(rs);
    return { channelKey: k, channelName: rs[0].channelName, p: perUnit(e, own), e, picked: d.selected.includes(k) };
  }).sort((a, b) => b.p.netSales - a.p.netSales);
  const read = quickRead(u, { channels: channels.filter((c) => c.picked), customers: d.customers, mix: d.mix });
  const rebuy = rebuyRate(d.customers);

  return (
    <>
      {back ?? <Crumbs items={[["Products", productsHref], [d.title, null]]} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {p?.imageUrl && <img src={p.imageUrl} alt="" width={44} height={44} className="h-11 w-11 rounded-md border border-[var(--border)] object-cover" />}
        <PageTitle>{d.title}</PageTitle>
        {p ? <Tag tone={p.status === "ACTIVE" ? "good" : undefined}>{p.status ? p.status.charAt(0) + p.status.slice(1).toLowerCase() : "Product"}</Tag> : <Tag>Not in the Shopify catalogue</Tag>}
        {p?.productType && <Tag>{p.productType}</Tag>}
        {actions}
        <span className="muted ml-auto text-sm">Selected sales channels · {fmtRange(d.range)}</span>
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Tile label="Units sold" info="productUnitsNet" value={fmt(total.sold - total.returned, "int")} sub={total.returned ? `after ${fmt(total.returned, "int")} returned` : "none returned"} vs={pTotal ? vs(total.sold - total.returned, pTotal.sold - pTotal.returned, "int") : undefined} />
        <Tile label="Total sales" info="productTotalSales" value={fmt(u.netSales, "money")} sub={total.discounts ? `after ${fmt(total.discounts, "money")} discounts` : undefined} vs={vs(u.netSales, pu?.netSales, "money")} />
        <Tile label="Orders" info="productOrdersWith" value={fmt(d.orders.rows.length, "int")} sub={d.orders.rows.length ? `${(d.orders.rows.length / Math.max(1, new Set(d.orders.rows.map((o) => o.customerId ?? o.id)).size)).toFixed(2)} per buyer` : undefined} vs={d.orders.prev ? vs(d.orders.rows.length, d.orders.prev.orders, "int") : undefined} />
        <Tile label="Profit per unit" info="productProfitUnit" value={u.units ? usd(u.profit) : "–"} sub={!u.units ? undefined : u.missingCost > 0.05 ? "product cost missing, reads too high" : `${usd(u.profitBeforeAds)} before ads`} vs={u.units && pu?.units ? vs(u.profit, pu.profit, usd) : undefined} />
        <Tile label="Margin after ads" info="productMarginUnit" value={pct0(u.margin)} sub={u.units ? `${fmt(u.profitTotal, "money")} profit in total` : undefined} vs={u.units && pu?.units ? vs(u.margin, pu.margin, "pct") : undefined} />
        <Tile label="Buy it again" info="productRebuy" value={rebuy ? pct0(rebuy.rate) : "–"} sub={rebuy ? `${within(rebuy.days)}${d.customers?.medianDays && d.customers.reliable ? `, usually after ${Math.round(d.customers.medianDays)} days` : ""}` : "not enough history yet"} />
        <Tile label={d.stock == null ? "Product page views" : "In stock"} info={d.stock == null ? "productViews" : "stock"} value={d.stock == null ? fmt(d.web.views, "int") : fmt(d.stock, "int")}
          sub={d.web.views ? `${fmt(d.web.views, "int")} page views${d.web.atc ? `, ${fmt(div(d.web.atc, d.web.views), "pct")} added to cart` : ""}` : d.stock != null && total.sold ? `${Math.round(d.stock / Math.max((total.sold - total.returned) / Math.max(d.series.length, 1), 0.01)).toLocaleString()} days at this pace` : undefined} />
      </section>

      <nav className="tabs" aria-label="Product sections">
        {PRODUCT_TABS.map(([k, label]) => <Link key={k} href={tabHref[k]} className={`tab ${k === tab ? "on" : ""}`} aria-current={k === tab ? "page" : undefined}>{label}</Link>)}
      </nav>

      {tab === "overview" && <Overview d={d} read={read} channels={channels} isOwner={isOwner} profitHref={tabHref.profit} ordersHref={tabHref.orders} />}
      {tab === "orders" && <OrdersTab d={d} />}
      {tab === "profit" && <Profit d={d} u={u} total={total} sel={sel} channels={channels} />}
      {tab === "customers" && <CustomersTab d={d} />}
    </>
  );
}

// ---------------------------------------------------------------- Overview

function Overview({ d, read, channels, isOwner, profitHref, ordersHref }: { d: ProductView; read: ReturnType<typeof quickRead>; channels: (ChannelUnit & { picked: boolean })[]; isOwner: boolean; profitHref: string; ordersHref: string }) {
  const p = d.product;
  // The newest orders with it in the header dates and sales channels.
  const recent = d.orders.rows.slice(0, 12).map((o) => {
    const ls = o.lines.filter((l) => l.focus);
    return { id: o.id, name: o.name, at: o.at, channelName: o.channelName, cancelled: Boolean(o.cancelled), qty: ls.reduce((a, l) => a + l.qty, 0), revenue: ls.reduce((a, l) => a + (l.net ?? l.paid), 0) };
  });
  return (
    <div className="space-y-6">
      <section className="card p-4">
        <div className="flex items-baseline justify-between"><h2 className="section">Quick read</h2><Link href={profitHref} className="rec-link text-xs">See every number</Link></div>
        <ul className="space-y-1.5 text-sm">
          {read.map((r, i) => (
            <li key={i} className="flex gap-2"><span aria-hidden className="mt-[7px] h-1.5 w-1.5 flex-none rounded-full" style={{ background: r.tone === "bad" ? "var(--st-critical)" : r.tone === "good" ? "var(--st-good)" : "var(--text-secondary)" }} /><span>{r.text}</span></li>
          ))}
        </ul>
      </section>

      <section className="card p-4">
        <div className="mb-2 flex items-baseline justify-between"><h2 className="section">Net sales by day<InfoTip term="productNetSales" /></h2><span className="muted text-xs">All time: {fmt(d.lifetime.units, "int")} units, {fmt(d.lifetime.revenue, "money")}{d.lifetime.first ? `, first sold ${dateShort(d.lifetime.first)}` : ""}</span></div>
        <TrendChart data={d.series} series={[{ key: "revenue", label: "Net sales", color: "var(--series-1)" }]} height={200} />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Where it sells</h2>
            <DataTable>
              <thead><tr><th>Sales channel</th><th className="num">Units</th><th className="num">Net sales</th><th className="num">Average price paid<InfoTip term="unitNetPrice" /></th><th className="num">Profit per unit<InfoTip term="productProfitUnit" /></th></tr></thead>
              <tbody>
                {channels.map((c) => (
                  <tr key={c.channelKey}><td>{c.channelName}{!c.picked && <span className="muted ml-2 text-xs">not in totals</span>}</td><td className="num">{fmt(c.p.units, "int")}</td><td className="num">{fmt(c.p.netSales, "money")}</td><td className="num">{c.p.units ? usd(c.p.netPrice) : "–"}</td><td className={`num ${c.p.profit < 0 ? "text-[var(--bad-text)]" : ""}`}>{c.p.units ? usd(c.p.profit) : "–"}</td></tr>
                ))}
                {!channels.length && <tr><td colSpan={5} className="muted">No sales for these dates.</td></tr>}
              </tbody>
            </DataTable>
          </section>

          <section className="card overflow-x-auto p-4">
            <div className="mb-2 flex items-baseline justify-between"><h2 className="section">Latest orders with this product</h2><Link href={ordersHref} className="rec-link text-xs">All {fmt(d.orders.rows.length, "int")} orders and how people buy it</Link></div>
            {isOwner ? (
              <DataTable>
                <thead><tr><th>Order</th><th>Date</th><th>Sales channel</th><th className="num">Qty</th><th className="num">Product sales</th></tr></thead>
                <tbody>
                  {recent.map((o) => (
                    <tr key={o.id}><td><Link className="rec-link" href={`/orders/${encodeURIComponent(o.id)}`}>{o.name}</Link>{o.cancelled && <span className="muted ml-2 text-xs">cancelled</span>}</td><td>{dateShort(o.at)}</td><td>{o.channelName}</td><td className="num">{o.qty}</td><td className="num">{usd(o.revenue)}</td></tr>
                  ))}
                  {!recent.length && <tr><td colSpan={5} className="muted">No orders with it in these dates.</td></tr>}
                </tbody>
              </DataTable>
            ) : <p className="muted text-sm"><Link href="/signin" className="rec-link">Sign in</Link> to see single orders here.</p>}
          </section>
        </div>

        <div className="space-y-6">
          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Bought together with<InfoTip term="boughtTogether" /></h2>
            <DataTable>
              <thead><tr><th>Product</th><th className="num">Orders</th></tr></thead>
              <tbody>
                {d.together.map((x) => <tr key={x.title}><td className="max-w-[16rem] truncate"><Link className="rec-link" href={productLink({ productId: x.productId, sku: x.productId ? null : x.sku, title: x.title })}>{x.title}</Link></td><td className="num">{x.orders}</td></tr>)}
                {!d.together.length && <tr><td colSpan={2} className="muted">Nothing else in the same orders.</td></tr>}
              </tbody>
            </DataTable>
          </section>

          {p && (
            <section className="card p-4">
              <h2 className="section mb-2">How this record is linked</h2>
              <dl className="rec-facts">
                <div><dt>Shopify product id</dt><dd className="rec-id">{p.id}</dd></div>
                {p.handle && <div><dt>Store page</dt><dd className="rec-id">/products/{p.handle}</dd></div>}
                {p.vendor && <div><dt>Vendor</dt><dd>{p.vendor}</dd></div>}
              </dl>
              <p className="muted mt-2 text-xs">Order lines carry this product id and the SKU. Costs follow the SKU; page views follow the product id.</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Orders

export function OrdersTab({ d }: { d: ProductView }) {
  const o = d.orders, f = orderFacts(o.rows), p = o.prev;
  const share = o.storeOrders ? f.orders / o.storeOrders : null, prevShare = p && o.prevStoreOrders ? p.orders / o.prevStoreOrders : null;
  const n2 = (v: number) => v.toFixed(2);
  return (
    <div className="space-y-4">
      {o.capped && <p className="muted text-sm">Showing the newest {fmt(o.rows.length, "int")} orders. Pick fewer days to see them all.</p>}
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Orders with it" info="productOrdersWith" value={fmt(f.orders, "int")} sub={`${fmt(f.units, "int")} units · ${fmt(f.sales, "money")}`} vs={p ? vs(f.orders, p.orders, "int") : undefined} />
        <Tile label="Buyers" info="productOrderBuyers" value={fmt(f.buyers, "int")} sub={`${fmt(f.newCustomers, "int")} orders from new customers`} vs={p ? vs(f.buyers, p.buyers, "int") : undefined} />
        <Tile label="Orders per buyer" info="productOrdersPerBuyer" value={f.buyers ? n2(f.ordersPerBuyer) : "–"} sub="how often one person ordered it here" vs={p?.buyers ? vs(f.ordersPerBuyer, p.ordersPerBuyer, n2) : undefined} />
        <Tile label="Units per order" info="productUnitsPerOrder" value={f.orders ? n2(f.unitsPerOrder) : "–"} sub={f.orders ? `${pct0(f.alone / f.orders)} of orders had only this product` : undefined} vs={p?.orders ? vs(f.unitsPerOrder, p.unitsPerOrder, n2) : undefined} />
        <Tile label="Average order with it" info="productOrderAov" value={f.orders ? usd(f.aov) : "–"} sub="the whole order, every product" vs={p?.orders ? vs(f.aov, p.aov, usd) : undefined} />
        <Tile label="Share of all orders" info="productOrderShare" value={share == null ? "–" : pct0(share)} sub={o.storeOrders ? `of ${fmt(o.storeOrders, "int")} store orders` : undefined} vs={share != null && prevShare != null ? vs(share, prevShare, "pct") : undefined} />
        <Tile label="Bought it before" info="productBoughtBefore" value={f.orders ? pct0(f.again / f.orders) : "–"} sub={`${fmt(f.again, "int")} orders from people coming back for it`} vs={p?.orders ? vs(f.again / Math.max(f.orders, 1), p.again / p.orders, "pct") : undefined} />
        <Tile label="Days since last time" info="productDaysSince" value={f.medianGap == null ? "–" : `${Math.round(f.medianGap)} days`} sub={f.medianGap == null ? `${fmt(f.gapOrders, "int")} repeat orders, needs 5` : "for people buying it again"} vs={f.medianGap != null && p?.medianGap != null ? vs(f.medianGap, p.medianGap, (x) => `${Math.round(x)} days`, { good: "down" }) : undefined} />
      </section>
      <ProductOrders rows={o.rows} days={o.days} keep={o.keep} multiDay={d.range.from !== d.range.to} />
    </div>
  );
}

// ---------------------------------------------------------------- Profit and pricing

/** Under the shipping label: where the number comes from, and what it costs when it shares a box. */
function shipNote(u: PerUnit): string | null {
  if (u.units < 1) return null;
  const mixed = u.shipMixed != null && u.mixedShare >= 0.05 ? ` When it shared a box with other items (${pct0(u.mixedShare)} of units), its share of that label was ${usd(u.shipMixed)}.` : "";
  return u.shipBasis === "alone"
    ? `What one unit costs to ship on its own, from ${fmt(u.aloneOrders, "int")} orders with only this product.${mixed}`
    : `Estimate: only ${fmt(u.aloneOrders, "int")} orders had just this product, so this is its share of mixed orders' labels, split by what each item costs to ship on its own.`;
}

type Line = { label: string; term: TermKey; v: number; sign: "" | "−" | "+" | "="; strong?: boolean; note?: string | null; bad?: boolean; above?: boolean };

function Profit({ d, u, total, sel, channels }: { d: ProductView; u: PerUnit; total: ReturnType<typeof sumEcon>; sel: EconRow[]; channels: (ChannelUnit & { picked: boolean })[] }) {
  // Say what's missing once it touches at least 1% of the units.
  const some = (m: [string, number][], base: number) => (m.reduce((a, [, x]) => a + x, 0) >= Math.max(1, base * 0.01) ? m : []);
  const noFee = some(missingIn(sel, "noFeeUnits"), total.ordered), noShip = some(missingIn(sel, "noShipUnits"), total.ordered), noCost = some(missingIn(sel, "uncostedUnits"), total.sold);
  const names = (m: [string, number][]) => m.map(([n]) => n).join(", ");
  const units = (m: [string, number][]) => Math.round(m.reduce((a, [, x]) => a + x, 0)).toLocaleString();
  const lines: Line[] = [
    { label: "Full price", term: "unitFullPrice", v: u.fullPrice, sign: "", above: true },
    { label: "Discounts", term: "unitDiscount", v: u.discount, sign: "−", above: true, note: u.fullPrice > 0 && u.discount / u.fullPrice >= 0.05 ? `${pct0(u.discount / u.fullPrice)} off the full price on average` : null },
    { label: "Refunds", term: "unitRefunds", v: u.refunds, sign: "−", above: true },
    { label: "Average price paid", term: "unitNetPrice", v: u.netPrice, sign: "=", strong: true },
    { label: "Shipping the buyer paid", term: "unitShipCharged", v: u.shipCharged, sign: "+" },
    { label: "Product cost", term: "unitCost", v: u.cost, sign: "−", note: noCost.length ? `No cost on file for ${units(noCost)} units` : null, bad: noCost.length > 0 },
    { label: "Shipping label", term: "unitShipping", v: u.ship, sign: "−", note: [shipNote(u), noShip.length ? `No label cost for ${units(noShip)} units (${names(noShip)}).` : null].filter(Boolean).join(" "), bad: noShip.length > 0 || u.shipBasis === "shared" },
    { label: "Payment fee", term: "unitPayFee", v: u.payFee, sign: "−" },
    { label: "Marketplace fee", term: "unitChanFee", v: u.chanFee, sign: "−", note: noFee.length ? `Not loaded yet for ${units(noFee)} units (${names(noFee)})` : null, bad: noFee.length > 0 },
    { label: "Profit before ads", term: "unitProfitBeforeAds", v: u.profitBeforeAds, sign: "=", strong: true },
    { label: "Ad cost", term: "unitAds", v: u.ads, sign: "−" },
    { label: "Profit per unit", term: "productProfitUnit", v: u.profit, sign: "=", strong: true },
  ];
  const max = Math.max(u.fullPrice, u.netPrice + u.shipCharged, 0.01);
  // Items for the simulator: everything together, then each SKU with enough sales.
  const bySku = new Map<string, EconRow[]>();
  for (const r of sel) { const k = (r.sku ?? "").toLowerCase(); bySku.set(k, [...(bySku.get(k) ?? []), r]); }
  const skuRows = [...bySku].map(([k, rs]) => ({ key: k, sku: rs[0].sku, variant: d.variants.find((v) => (v.sku ?? "").toLowerCase() === k)?.name ?? rs.find((r) => r.variant && r.variant !== "Default Title")?.variant ?? null, p: perUnit(sumEcon(rs), itemRates(total, itemRates(sumEcon(d.econ.rows)))) }))
    .sort((a, b) => b.p.units - a.p.units);
  const sim: SimItem[] = [{ key: "*", label: skuRows.length > 1 ? "All variants together" : d.title, p: u },
    ...(skuRows.length > 1 ? skuRows.filter((s) => s.p.units >= 20).map((s) => ({ key: s.key, label: [s.variant, s.sku].filter(Boolean).join(" · ") || "No SKU", p: s.p })) : [])];
  // Months with no sales are gaps, not $0.
  const trend = d.trend.map((m) => ({ day: `${m.month.slice(0, 4)}-${MONTHS[Number(m.month.slice(5, 7)) - 1]}`, price: m.units ? div(m.netSales, m.units) : null, cost: m.units ? div(m.cogs, m.units) : null })) as unknown as Record<string, number | string>[];

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-5">
        <section className="card overflow-x-auto p-4 xl:col-span-3">
          <div className="flex items-baseline justify-between"><h2 className="section">Where each sale goes<InfoTip term="productProfitUnit" /></h2><span className="muted text-xs">per unit sold · {fmt(u.units, "int")} units · selected sales channels</span></div>
          <DataTable>
            <thead><tr><th>Per unit</th><th className="w-[38%]"></th><th className="num">Per unit</th><th className="num">In total</th><th className="num">Of price paid</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.label} className={l.strong ? "font-semibold" : undefined}>
                  <td className="whitespace-nowrap"><span className="muted inline-block w-3 font-normal">{l.sign}</span>{l.label}<InfoTip term={l.term} />{l.note && <div className={`ml-3 max-w-[20rem] whitespace-normal text-xs font-normal ${l.bad ? "text-[var(--warn-text)]" : "muted"}`}>{l.note}</div>}</td>
                  <td className="align-middle">
                    <div className="h-2 rounded-sm" style={{ width: `${Math.max(0, Math.min(100, (Math.abs(l.v) / max) * 100))}%`, minWidth: l.v ? 2 : 0, background: l.strong ? (l.v < 0 ? "var(--st-critical)" : "var(--series-1)") : "color-mix(in srgb, var(--text-secondary) 45%, transparent)" }} />
                  </td>
                  <td className={`num ${l.strong && l.v < 0 ? "text-[var(--bad-text)]" : ""}`}>{usd(l.v)}</td>
                  <td className="num">{fmt(l.v * u.units, "money")}</td>
                  <td className="num muted">{u.netPrice > 0 && !l.above ? pct0(l.v / u.netPrice) : ""}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <p className="muted mt-2 text-xs">
            A unit is one item as it sells (a 3-pack is one unit). Shipping and payment fee are what one unit costs when it is the only thing in the order. Marketplace fees are shared by what was paid.
            {d.econ.adSpend > 0 && ` Ad cost is this product's share of ${fmt(d.econ.adSpend, "money")} spent on ads in these dates, by what each channel's credited orders bought.`}
          </p>
        </section>

        <section className="card p-4 xl:col-span-2">
          <h2 className="section">Try a different price<InfoTip term="priceSim" /></h2>
          <PriceSimulator items={sim} />
        </section>
      </div>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Profit per unit by sales channel<InfoTip term="channelEconomics" /></h2>
        <DataTable>
          <thead><tr>
            <th>Sales channel</th><th className="num">Units</th><th className="num">Average price paid<InfoTip term="unitNetPrice" /></th><th className="num">Product cost<InfoTip term="unitCost" /></th>
            <th className="num">Shipping<InfoTip term="unitShipping" /></th><th className="num">Fees<InfoTip term="unitChanFee" /></th><th className="num">Ad cost<InfoTip term="unitAds" /></th><th className="num">Profit per unit<InfoTip term="productProfitUnit" /></th><th className="num">Margin</th>
          </tr></thead>
          <tbody>
            {channels.map((c) => {
              const ship = c.p.ship - c.p.shipCharged, fees = c.p.payFee + c.p.chanFee;
              return (
                <tr key={c.channelKey}>
                  <td>{c.channelName}{!c.picked && <span className="muted ml-2 text-xs">not in totals</span>}</td>
                  <td className="num">{fmt(c.p.units, "int")}</td>
                  <td className="num">{c.p.units ? usd(c.p.netPrice) : "–"}</td>
                  <td className="num">{c.p.units ? usd(c.p.cost) : "–"}</td>
                  <td className="num">{c.p.missingShip > 0.5 ? <span className="text-[var(--warn-text)]">no label cost</span> : usd(ship)}</td>
                  <td className="num">{c.p.missingFee > 0.5 ? <span className="text-[var(--warn-text)]">not loaded</span> : usd(fees)}</td>
                  <td className="num">{usd(c.p.ads)}</td>
                  <td className={`num font-semibold ${c.p.profit < 0 ? "text-[var(--bad-text)]" : ""}`}>{c.p.units ? usd(c.p.profit) : "–"}</td>
                  <td className="num">{pct0(c.p.margin)}</td>
                </tr>
              );
            })}
            {!channels.length && <tr><td colSpan={9} className="muted">No sales for these dates.</td></tr>}
          </tbody>
        </DataTable>
        <p className="muted mt-2 text-xs">Shipping here is the label less what the buyer paid for shipping. Where a cost isn&apos;t loaded yet the profit shown leaves it out, so it reads too high for that channel.</p>
      </section>

      <div className="space-y-6">
        <section className="card p-4">
          <h2 className="section mb-2">Price paid vs product cost, by month<InfoTip term="priceVsCost" /></h2>
          <TrendChart data={trend} fmt="price" series={[{ key: "price", label: "Average price paid", color: "var(--series-1)" }, { key: "cost", label: "Product cost", color: "var(--series-2)" }]} height={220} />
          <p className="muted mt-1 text-xs">Last 12 months, selected sales channels. The gap between the lines is what is left for shipping, fees, ads and profit.</p>
        </section>

        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Variants and SKUs</h2>
          <DataTable>
            <thead><tr><th>SKU</th><th>Variant</th><th className="num">Price</th><th className="num">Cost today</th><th className="num">Average paid</th><th className="num">Profit per unit</th><th className="num">Stock</th><th className="num">Units</th></tr></thead>
            <tbody>
              {d.variants.map((r, i) => {
                const s = skuRows.find((x) => x.key === (r.sku ?? "").toLowerCase()), cost = r.sku ? d.costNow[r.sku.toLowerCase()] : undefined;
                return (
                  <tr key={`${r.sku}-${i}`} className={d.highlightSku && r.sku?.toLowerCase() === d.highlightSku.toLowerCase() ? "bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]" : undefined}>
                    <td className="rec-id">{r.sku ?? "no SKU"}{!r.live && <span className="muted ml-2 font-sans text-xs">no longer in catalogue</span>}</td>
                    <td>{r.name ?? "–"}</td>
                    <td className="num">{r.price == null ? "–" : usd(r.price)}</td>
                    <td className="num">{cost == null ? <span className={r.sku ? "text-[var(--bad-text)]" : ""}>{r.sku ? "missing" : "–"}</span> : usd(cost)}</td>
                    <td className="num">{s?.p.units ? usd(s.p.netPrice) : "–"}</td>
                    <td className={`num ${s && s.p.profit < 0 ? "text-[var(--bad-text)]" : ""}`}>{s?.p.units ? usd(s.p.profit) : "–"}</td>
                    <td className="num">{r.stock == null ? "–" : fmt(r.stock, "int")}</td>
                    <td className="num">{s ? fmt(s.p.units, "int") : "–"}</td>
                  </tr>
                );
              })}
              {!d.variants.length && <tr><td colSpan={8} className="muted">No variants on record.</td></tr>}
            </tbody>
          </DataTable>
          <p className="muted mt-2 text-xs">Cost today is the latest Inventory Hub cost for the SKU, or the one you entered on the Costs page. Wholesale case SKUs sold by the unit are costed per unit on the order.</p>
          {d.costs.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs font-medium">Cost history ({d.costs.length} changes)</summary>
              <DataTable className="mt-2">
                <thead><tr><th>From</th><th>SKU</th><th className="num">Unit cost</th><th>Source</th></tr></thead>
                <tbody>{d.costs.slice(0, 14).map((c, i) => <tr key={i}><td>{dateShort(c.from)}</td><td className="rec-id">{c.sku}</td><td className="num">{usd(c.cost)}</td><td>{c.source === "manual" ? "Entered by you" : "Inventory Hub"}</td></tr>)}</tbody>
              </DataTable>
            </details>
          )}
        </section>
      </div>
      {total.sold === 0 && <p className="muted text-sm">No sales in these dates. Pick a longer date range to see the numbers.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- Customers

function Bar({ v, color = "var(--series-1)" }: { v: number; color?: string }) {
  return <div className="h-2 rounded-sm" style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, minWidth: v > 0 ? 2 : 0, background: color }} />;
}

function CustomersTab({ d }: { d: ProductView }) {
  const c = d.customers, m = d.mix;
  if (!c) return <p className="muted text-sm">No customers have bought this product on the selected sales channels yet.</p>;
  const again = rebuyRate(c), any = rebuyRate(c, "anyAgain");
  const rate = (x: { eligible: number; again: number } | undefined) => (x && x.eligible >= 20 ? x.again / x.eligible : null);
  const anyRate = (x: { eligible: number; anyAgain: number } | undefined) => (x && x.eligible >= 20 ? x.anyAgain / x.eligible : null);
  const ltv = c.ltv && c.ltv.customers >= 20 ? c.ltv : null;
  const per = ltv ? div(ltv.net, ltv.customers) : 0, basePer = ltv ? div(ltv.baseNet, ltv.baseCustomers) : 0;
  const curveMax = Math.max(...c.curve.map((x) => anyRate(x) ?? 0), 0.01);

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Buyers, all time" info="productBuyers" value={fmt(c.buyers, "int")} sub="people who bought it" />
        <Tile label="Buy it again" info="productRebuy" value={again ? pct0(again.rate) : "–"} sub={again ? within(again.days) : "not enough history yet"} />
        <Tile label="Days to reorder" info="daysToReorder" value={c.medianDays != null && c.reliable ? `${Math.round(c.medianDays)} days` : "–"} sub={c.reliable && c.p25 != null && c.p75 != null ? `most between ${Math.round(c.p25)} and ${Math.round(c.p75)} days` : `${c.reorders} reorders on record, needs 20`} />
        <Tile label="Order anything again" info="repeatCurve" value={any ? pct0(any.rate) : "–"} sub={any ? within(any.days) : "not enough history yet"} />
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Bought it again within<InfoTip term="repeatCurve" /></h2>
          <DataTable>
            <thead><tr><th>Within</th><th className="num">This product</th><th className="w-[30%]"></th><th className="num">Anything</th><th className="w-[30%]"></th></tr></thead>
            <tbody>
              {c.curve.map((x) => (
                <tr key={x.days}>
                  <td className="whitespace-nowrap">{x.days === 365 ? "1 year" : `${x.days} days`}</td>
                  <td className="num">{pct0(rate(x))}</td><td className="align-middle"><Bar v={(rate(x) ?? 0) / curveMax} /></td>
                  <td className="num">{pct0(anyRate(x))}</td><td className="align-middle"><Bar v={(anyRate(x) ?? 0) / curveMax} color="color-mix(in srgb, var(--text-secondary) 45%, transparent)" /></td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <p className="muted mt-2 text-xs">Each row counts only buyers whose first purchase is at least that long ago, so every row is a fair share.</p>
        </section>

        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">What they buy next<InfoTip term="nextProducts" /></h2>
          {c.next.length ? (
            <DataTable>
              <thead><tr><th>In their next order</th><th className="num">Buyers</th><th className="w-[30%]"></th></tr></thead>
              <tbody>
                {c.next.map((x) => (
                  <tr key={x.key}>
                    <td className="max-w-[18rem] truncate">{x.same ? <b>This product again</b> : <Link className="rec-link" href={productLink({ productId: x.productId, title: x.title })}>{x.title}</Link>}</td>
                    <td className="num">{pct0(div(x.customers, c.nextBase))}</td>
                    <td className="align-middle"><Bar v={div(x.customers, c.nextBase) / Math.max(div(c.next[0].customers, c.nextBase), 0.01)} /></td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          ) : <p className="muted text-sm">No buyer has ordered again yet.</p>}
          {c.nextBase > 0 && <p className="muted mt-2 text-xs">Out of {fmt(c.nextBase, "int")} buyers who placed another order.</p>}
        </section>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card p-4">
          <h2 className="section mb-2">First-year value of customers who start here<InfoTip term="productLtv" /></h2>
          {ltv ? (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div><div className="muted text-xs">Started with this product</div><div className="text-[20px] font-semibold tabular-nums">{usd(per)}</div><div className="muted text-xs">{(ltv.orders / ltv.customers).toFixed(1)} orders · {fmt(ltv.customers, "int")} customers</div></div>
                <div><div className="muted text-xs">Every new customer</div><div className="text-[20px] font-semibold tabular-nums">{usd(basePer)}</div><div className="muted text-xs">{(ltv.baseOrders / Math.max(ltv.baseCustomers, 1)).toFixed(1)} orders · {fmt(ltv.baseCustomers, "int")} customers</div></div>
              </div>
              <p>{per >= basePer ? `Customers who start with it spend ${pct0(div(per - basePer, basePer))} more in their first year than the average new customer.` : `Customers who start with it spend ${pct0(div(basePer - per, basePer))} less in their first year than the average new customer.`}</p>
            </div>
          ) : <p className="muted text-sm">Fewer than 20 customers started with this product 1 to 2 years ago, too few to compare.</p>}
        </section>

        <section className="card p-4">
          <h2 className="section mb-2">Who buys it in these dates</h2>
          <div className="space-y-3 text-sm">
            <div>
              <div className="flex justify-between"><span>Bought by new customers<InfoTip term="newBuyerShare" /></span><b className="tabular-nums">{pct0(div(m.newUnits, m.units))}</b></div>
              <Bar v={div(m.newUnits, m.units)} />
            </div>
            <div>
              <div className="flex justify-between"><span>Sold with a discount<InfoTip term="discountShare" /></span><b className="tabular-nums">{pct0(div(m.discUnits, m.units))}</b></div>
              <Bar v={div(m.discUnits, m.units)} color="var(--series-2)" />
              {m.discUnits > 0 && <p className="muted mt-1 text-xs">{pct0(div(m.discAmount, m.grossAmount))} off on average across all units.</p>}
            </div>
            {m.codes.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="muted text-xs">Most used codes:</span>{m.codes.map((x) => <span key={x.code} className="chip">{x.code} <span className="muted">{x.orders}</span></span>)}</div>}
          </div>
        </section>
      </div>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Top buyers<InfoTip term="topBuyers" /></h2>
        {d.top ? (
          <DataTable>
            <thead><tr><th>Customer</th><th className="num">Orders with it</th><th className="num">Units</th><th className="num">Spent on it</th><th>Last bought</th></tr></thead>
            <tbody>
              {d.top.map((t) => <tr key={t.id}><td><Link className="rec-link" href={`/customers/${encodeURIComponent(t.id)}`}>{t.name}</Link></td><td className="num">{t.orders}</td><td className="num">{fmt(t.units, "int")}</td><td className="num">{usd(t.spent)}</td><td>{dateShort(t.last)}</td></tr>)}
              {!d.top.length && <tr><td colSpan={5} className="muted">No buyers yet.</td></tr>}
            </tbody>
          </DataTable>
        ) : <p className="muted text-sm"><Link href="/signin" className="rec-link">Sign in</Link> to see who buys it.</p>}
      </section>
    </div>
  );
}
