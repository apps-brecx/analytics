import Link from "next/link";
import { AddToList } from "@/components/lists/AddToList";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { TrendChart } from "@/components/TrendChart";
import { Crumbs, Tag } from "@/components/search/Bits";
import { Tile } from "@/components/site/Bits";
import { ownerState } from "@/lib/connect/owner";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { productDetail, type ProductKey } from "@/lib/records";
import { dateShort, orderHref, productHref, usd } from "@/lib/search";
import { InfoTip } from "@/components/ui/InfoTip";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const rate = (a: number, b: number) => (b ? a / b : 0);

export default async function ProductPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const f = await getFilters(searchParams);
  const id = decodeURIComponent(params.id);
  const sku = one(searchParams.sku).slice(0, 120), title = one(searchParams.title).slice(0, 300);
  const key: ProductKey | null = id === "sku" ? (sku ? { sku } : null) : id === "item" ? (title ? { title } : null) : /^[A-Za-z0-9_-]{1,40}$/.test(id) ? { productId: id } : null;
  const [d, { isOwner }] = await Promise.all([key ? productDetail(key, f.range, f.channels) : null, ownerState()]);
  if (!d) notFound();
  const { product: p, totals: t, lifetime: life } = d;
  const gp = t.revenue - t.cogs;
  const sold = new Map(d.bySku.map((r) => [(r.sku ?? "").toLowerCase(), r]));
  const stock = p?.variants.some((v) => v.inventory != null) ? p.variants.reduce((a, v) => a + (v.inventory ?? 0), 0) : null;
  const keep = qs(f, {});
  // Variants in the catalogue, then anything else that sold under this product (old or renamed SKUs).
  const rows = [
    ...(p?.variants ?? []).map((v) => ({ sku: v.sku, name: v.title && v.title !== "Default Title" ? v.title : null, price: v.price == null ? null : Number(v.price), stock: v.inventory, live: true })),
    ...d.bySku.filter((r) => !p?.variants.some((v) => (v.sku ?? "").toLowerCase() === (r.sku ?? "").toLowerCase())).map((r) => ({ sku: r.sku, name: r.variant, price: null as number | null, stock: null as number | null, live: false })),
  ];

  return (
    <Shell path="/products" sp={searchParams}>
      <Crumbs items={[["Products", `/products${keep}`], [d.title, null]]} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {p?.imageUrl && <img src={p.imageUrl} alt="" width={44} height={44} className="h-11 w-11 rounded-md border border-[var(--border)] object-cover" />}
        <h1 className="page">{d.title}</h1>
        {p ? <Tag tone={p.status === "ACTIVE" ? "good" : undefined}>{p.status ? p.status.charAt(0) + p.status.slice(1).toLowerCase() : "Product"}</Tag> : <Tag>Not in the Shopify catalogue</Tag>}
        {p?.productType && <Tag>{p.productType}</Tag>}
        <span className="muted ml-auto text-sm">Selected sales channels · {f.range.from} to {f.range.to}</span>
        {p && <AddToList kind="product" id={p.id} small />}
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Units sold" info="productUnits" value={fmt(t.units, "int")} sub={`in ${fmt(t.orders, "int")} orders`} />
        <Tile label="Revenue" info="productRevenue" value={fmt(t.revenue, "money")} sub={t.discounts ? `after ${usd(t.discounts)} discounts` : "after line discounts"} />
        <Tile label="Gross profit" info="productGrossProfit" value={t.cogs ? fmt(gp, "money") : "–"} sub={t.uncosted ? `${t.uncosted} sold lines have no cost` : `product cost ${fmt(t.cogs, "money")}`} status={t.uncosted ? "warn" : null} statusLabel="Cost missing" />
        <Tile label="Margin" info="productRecMargin" value={t.cogs ? fmt(rate(gp, t.revenue), "pct") : "–"} sub={t.units && t.cogs ? `${usd(gp / t.units)} profit per unit` : undefined} />
        <Tile label="New-customer orders" info="productNewOrders" value={fmt(rate(t.newOrders, t.orders), "pct")} sub={`${fmt(t.newOrders, "int")} first orders`} />
        <Tile label={stock == null ? "Product page views" : "In stock"} info={stock == null ? "productViews" : "stock"} value={stock == null ? fmt(d.web.views, "int") : fmt(stock, "int")} sub={d.web.views ? `${fmt(d.web.views, "int")} views, ${fmt(rate(d.web.atc, d.web.views), "pct")} added to cart` : stock != null && t.units ? `${Math.round(stock / Math.max(t.units / d.series.length, 0.01)).toLocaleString()} days at this pace` : undefined} />
      </section>

      <section className="card p-4">
        <div className="mb-2 flex items-baseline justify-between"><h2 className="section">Revenue by day<InfoTip term="productRevenue" /></h2><span className="muted text-xs">All time: {fmt(life.units, "int")} units, {fmt(life.revenue, "money")}{life.first ? `, first sold ${dateShort(life.first)}` : ""}</span></div>
        <TrendChart data={d.series} series={[{ key: "revenue", label: "Revenue", color: "var(--series-1)" }]} height={220} />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Variants and SKUs</h2>
            <table className="data">
              <thead><tr><th>SKU</th><th>Variant</th><th className="num">Price</th><th className="num">Cost today</th><th className="num">Margin at price</th><th className="num">Stock</th><th className="num">Units sold</th><th className="num">Revenue</th></tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  const s = sold.get((r.sku ?? "").toLowerCase()), cost = r.sku ? d.costNow.get(r.sku.toLowerCase()) : undefined;
                  return (
                    <tr key={`${r.sku}-${i}`} className={sku && r.sku?.toLowerCase() === sku.toLowerCase() ? "bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]" : undefined}>
                      <td className="rec-id">{r.sku ?? "no SKU"}{!r.live && <span className="muted ml-2 font-sans text-xs">no longer in catalogue</span>}</td>
                      <td>{r.name ?? "–"}</td>
                      <td className="num">{r.price == null ? "–" : usd(r.price)}</td>
                      <td className="num">{cost == null ? <span className={r.sku ? "text-[var(--bad-text)]" : ""}>{r.sku ? "missing" : "–"}</span> : usd(cost)}</td>
                      <td className="num">{cost == null || !r.price ? "–" : fmt((r.price - cost) / r.price, "pct")}</td>
                      <td className="num">{r.stock == null ? "–" : fmt(r.stock, "int")}</td>
                      <td className="num">{s ? fmt(s.units, "int") : "–"}</td>
                      <td className="num">{s ? fmt(s.revenue, "money") : "–"}</td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={8} className="muted">No variants on record.</td></tr>}
              </tbody>
            </table>
            <p className="muted mt-2 text-xs">Cost today is the latest Inventory Hub cost for the SKU, or the one you entered on the Costs page. Wholesale case SKUs sold by the unit are costed per unit on the order.</p>
          </section>

          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Latest orders with this product</h2>
            {isOwner ? (
              <table className="data">
                <thead><tr><th>Order</th><th>Date</th><th>Sales channel</th><th className="num">Qty</th><th className="num">Product sales</th></tr></thead>
                <tbody>
                  {d.recent.map((o) => (
                    <tr key={o.id}><td><Link className="rec-link" href={orderHref(o.id)}>{o.name}</Link>{o.cancelled && <span className="muted ml-2 text-xs">cancelled</span>}</td><td>{dateShort(o.processedAt)}</td><td>{o.channelName}</td><td className="num">{o.qty}</td><td className="num">{usd(o.revenue)}</td></tr>
                  ))}
                  {!d.recent.length && <tr><td colSpan={5} className="muted">Not sold yet.</td></tr>}
                </tbody>
              </table>
            ) : <p className="muted text-sm"><Link href="/signin" className="rec-link">Sign in</Link> to see single orders here.</p>}
          </section>
        </div>

        <div className="space-y-6">
          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Where it sells</h2>
            <table className="data">
              <thead><tr><th>Sales channel</th><th className="num">Units</th><th className="num">Revenue</th></tr></thead>
              <tbody>
                {d.byChannel.map((c) => <tr key={c.channel}><td>{c.channel}</td><td className="num">{fmt(c.units, "int")}</td><td className="num">{fmt(c.revenue, "money")}</td></tr>)}
                {!d.byChannel.length && <tr><td colSpan={3} className="muted">No sales for these dates.</td></tr>}
              </tbody>
            </table>
            <p className="muted mt-2 text-xs">Every sales channel, including ones left out of the totals above.</p>
          </section>

          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Bought together with</h2>
            <table className="data">
              <thead><tr><th>Product</th><th className="num">Orders</th></tr></thead>
              <tbody>
                {d.together.map((x) => <tr key={x.title}><td className="max-w-[16rem] truncate"><Link className="rec-link" href={`${productHref({ productId: x.productId, sku: x.productId ? null : x.sku, title: x.title })}`}>{x.title}</Link></td><td className="num">{x.orders}</td></tr>)}
                {!d.together.length && <tr><td colSpan={2} className="muted">Nothing else in the same orders.</td></tr>}
              </tbody>
            </table>
          </section>

          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Cost history</h2>
            <table className="data">
              <thead><tr><th>From</th><th>SKU</th><th className="num">Unit cost</th><th>Source</th></tr></thead>
              <tbody>
                {d.costs.slice(0, 14).map((c, i) => <tr key={i}><td>{dateShort(c.from)}</td><td className="rec-id">{c.sku}</td><td className="num">{usd(c.cost)}</td><td>{c.source === "manual" ? "Entered by you" : "Inventory Hub"}</td></tr>)}
                {!d.costs.length && <tr><td colSpan={4} className="muted">No cost on record for these SKUs.</td></tr>}
              </tbody>
            </table>
            {d.costs.length > 14 && <p className="muted mt-2 text-xs">Showing the latest 14 of {d.costs.length} cost changes.</p>}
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
    </Shell>
  );
}
