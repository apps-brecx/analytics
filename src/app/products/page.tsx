import { PageTitle } from "@/components/PageTitle";
import { CellBar, DataTable, TableNote } from "@/components/ui/DataTable";
import { TableTools } from "@/components/ui/TableTools";
import Link from "next/link";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import { productHref } from "@/lib/search";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { Delta, vs } from "@/components/Card";
import { getFilters } from "@/lib/filters";
import { boughtTogether, firstProducts, productTable, type ProductRow } from "@/lib/products";
import { productFunnel } from "@/lib/funnel";
import { fmt } from "@/lib/format";
import { InfoTip } from "@/components/ui/InfoTip";
import { FilterTable } from "@/components/search/FilterTable";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const rate = (a: number, b: number) => (b ? a / b : 0);

const COLS = ["", "Product", "Orders", "Units", "Gross sales", "Discounts", "Returns", "Net sales", "COGS", "Gross profit", "Margin", "New-customer orders", "Buyers who reordered", "Views", "Add to cart", "Stock"];
/** The groups of columns above the table; the first is what shows to start with. */
const SETS = [
  { label: "Sales", cols: ["Orders", "Units", "Gross sales", "Discounts", "Returns", "Net sales"] },
  { label: "Profit", cols: ["Units", "Net sales", "COGS", "Gross profit", "Margin"] },
  { label: "Shoppers", cols: ["Views", "Add to cart", "Orders", "New-customer orders", "Buyers who reordered"] },
  { label: "Stock", cols: ["Units", "Stock"] },
  { label: "All", cols: COLS.slice(2) },
];

const SORTS: Record<string, [string, (r: ProductRow) => number]> = {
  revenue: ["Net sales", (r) => r.revenue], profit: ["Gross profit", (r) => r.revenue - r.cogs], units: ["Units", (r) => r.units],
  margin: ["Margin", (r) => rate(r.revenue - r.cogs, r.revenue)], new: ["New customers", (r) => r.newOrders], repeat: ["Repeat rate", (r) => rate(r.repeatCustomers, r.customers)],
};

export default async function Products({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const sort = one(searchParams.sort) ?? "revenue";
  const [rows, prevRows, pairs, firsts, shopped] = await Promise.all([productTable(f.range, f.channels), f.compareRange ? productTable(f.compareRange, f.channels) : null, boughtTogether(f.range, f.channels), firstProducts(f.range, f.channels), productFunnel(f.range)]);
  const sorted = [...rows].sort((a, b) => (SORTS[sort] ?? SORTS.revenue)[1](b) - (SORTS[sort] ?? SORTS.revenue)[1](a));
  const total = (list: ProductRow[]) => list.reduce((s, r) => ({ revenue: s.revenue + r.revenue, cogs: s.cogs + r.cogs, units: s.units + r.units, uncosted: s.uncosted + r.uncosted }), { revenue: 0, cogs: 0, units: 0, uncosted: 0 });
  const tot = total(rows);
  const top3 = rows.slice(0, 3).reduce((s, r) => s + r.revenue, 0);
  // The same headline figures for the comparison dates.
  const was = prevRows ? { ...total(prevRows), n: prevRows.length, top3: prevRows.slice(0, 3).reduce((s, r) => s + r.revenue, 0) } : null;
  // Several products can share a title (e.g. bundle sizes): tell them apart by SKU.
  const seen = new Map<string, number>();
  for (const r of rows) seen.set(r.title, (seen.get(r.title) ?? 0) + 1);
  const name = (r: ProductRow) => ((seen.get(r.title) ?? 0) > 1 && r.sku ? `${r.title} · ${r.sku}` : r.title);
  // Rows keyed by a Shopify product id can go on a list (rows keyed by a SKU or title are items no longer in the catalogue).
  const pid = (r: ProductRow) => (r.key !== r.title && r.key !== r.sku?.toLowerCase() ? r.key : null);
  const pids = sorted.map(pid).filter((x): x is string => Boolean(x));

  const wasBy = new Map((prevRows ?? []).map((r) => [r.key, r])), most = Math.max(0, ...rows.map((r) => r.revenue)), sum = (v: (r: ProductRow) => number) => rows.reduce((s, r) => s + v(r), 0);
  const Chg = ({ v, p }: { v: number; p: number | undefined }) => (p ? <span className="cell-chg"><Delta value={v} prev={p} /></span> : null);

  return (
    <Shell path="/products" sp={searchParams}>
      <div className="flex items-baseline justify-between">
        <PageTitle>Products</PageTitle>
        <span className="muted text-sm">Selected sales channels · {fmtRange(f.range)}</span>
      </div>

      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Stat label="Products sold" v={fmt(rows.length, "int")} info="productsSold" vs={vs(rows.length, was?.n, "int")} />
        <Stat label="Units" v={fmt(tot.units, "int")} info="units" vs={vs(tot.units, was?.units, "int")} />
        <Stat label="Net sales" v={fmt(tot.revenue, "money")} hint="gross sales − discounts − returns" info="netSales" vs={vs(tot.revenue, was?.revenue, "money")} />
        <Stat label="Gross margin" v={fmt(rate(tot.revenue - tot.cogs, tot.revenue), "pct")} hint={tot.uncosted ? `${tot.uncosted} lines have no cost yet` : undefined} info="productMargin" vs={was?.revenue ? vs(rate(tot.revenue - tot.cogs, tot.revenue), rate(was.revenue - was.cogs, was.revenue), "pct") : undefined} />
        <Stat label="Top 3 products share" v={fmt(rate(top3, tot.revenue), "pct")} info="top3Share" vs={was?.revenue ? vs(rate(top3, tot.revenue), rate(was.top3, was.revenue), "pct", { good: "neutral" }) : undefined} />
      </section>

      <section className="card overflow-x-auto p-4" data-ask="Products table">
        <FilterTable placeholder="Search products or SKUs" label="Search products in this table" noun={["product", "products"]} allHref="/search?in=product&q=" colSpan={16}
          empty="No product sales for these dates."
          id="products-main" count={rows.length} toolbar={rows.length > 0 && <TableTools table="products-main" name="Products" cols={COLS} lock={2} off={COLS.slice(2).filter((c) => !SETS[0].cols.includes(c))} sets={SETS} change={prevRows ? "off" : undefined} />}
          foot={rows.length > 1 && <tr><td className="sel-cell" /><td>Total</td><td className="num" title="An order with two products counts under both, so orders don't add up">–</td><td className="num">{fmt(tot.units, "int")}</td><td className="num">{fmt(sum((r) => r.gross), "money")}</td><td className="num">{sum((r) => r.discounts) ? fmt(sum((r) => r.discounts), "money") : "–"}</td><td className="num">{sum((r) => r.returns) ? fmt(sum((r) => r.returns), "money") : "–"}</td><td className="num">{fmt(tot.revenue, "money")}</td>
            {tot.uncosted ? <><td className="num">–</td><td className="num" title="Some products have no cost yet, so the total would read too high">–</td><td className="num">–</td></> : <><td className="num">{fmt(tot.cogs, "money")}</td><td className="num">{fmt(tot.revenue - tot.cogs, "money")}</td><td className="num">{fmt(rate(tot.revenue - tot.cogs, tot.revenue), "pct")}</td></>}
            <td className="num">–</td><td className="num">–</td><td className="num">{fmt(sum((r) => r.views), "int")}</td><td className="num">{sum((r) => r.views) ? fmt(rate(sum((r) => r.atc), sum((r) => r.views)), "pct") : "–"}</td><td className="num">{fmt(sum((r) => r.inventory ?? 0), "int")}</td></tr>}
          head={<tr><th className="sel-cell"><SelectAll kind="product" ids={pids} label="Tick every product in the table" /></th><th>Product</th><th className="num"><InfoTip term="productOrders" />Orders</th><th className="num"><InfoTip term="units" />Units</th><th className="num"><InfoTip term="grossSales" />Gross sales</th><th className="num"><InfoTip term="discounts" />Discounts</th><th className="num"><InfoTip term="returns" />Returns</th><th className="num" data-sort-start={sort === "revenue" ? "desc" : undefined}><InfoTip term="netSales" />Net sales</th><th className="num"><InfoTip term="cogs" />COGS</th><th className="num"><InfoTip label="Gross profit" text="Net sales − COGS for this product (shipping is not included here)." />Gross profit</th><th className="num"><InfoTip term="productMargin" />Margin</th>
              <th className="num"><InfoTip term="productNewOrders" />New-customer orders</th><th className="num"><InfoTip term="productReorder" />Buyers who reordered</th><th className="num"><InfoTip term="productViews" />Views</th><th className="num"><InfoTip term="productAtc" />Add to cart</th><th className="num"><InfoTip term="stock" />Stock</th></tr>}
          rows={sorted.map((r) => {
            const gp = r.revenue - r.cogs, m = rate(gp, r.revenue), p = wasBy.get(r.key);
            return { key: r.key, find: `${r.title} ${r.sku ?? ""}`, node: (
                <tr>
                  <td className="sel-cell">{pid(r) && <SelectBox kind="product" id={pid(r)!} label={`Tick ${name(r)}`} />}</td>
                  <td className="max-w-[20rem] truncate" title={`${r.title}${r.sku ? ` (${r.sku})` : ""}`}><Link className="rec-link" href={productHref({ productId: pid(r), sku: r.sku, title: r.title })}>{name(r)}</Link></td>
                  <td className="num">{fmt(r.orders, "int")}<Chg v={r.orders} p={p?.orders} /></td>
                  <td className="num">{fmt(r.units, "int")}<Chg v={r.units} p={p?.units} /></td>
                  <td className="num">{fmt(r.gross, "money")}</td>
                  <td className="num">{r.discounts ? fmt(r.discounts, "money") : "–"}</td>
                  <td className="num">{r.returns ? fmt(r.returns, "money") : "–"}</td>
                  <td className="num">{fmt(r.revenue, "money")}<Chg v={r.revenue} p={p?.revenue} /><CellBar value={r.revenue} max={most} /></td>
                  <td className="num">{r.uncosted && !r.cogs ? <Link href="/costs" className="tag tag-warn" title="This product sold but has no cost, so its profit can't be worked out">No cost yet</Link> : fmt(r.cogs, "money")}</td>
                  <td className="num">{r.uncosted && !r.cogs ? "–" : fmt(gp, "money")}</td>
                  <td className={`num ${r.cogs && m < 0.4 ? "text-[var(--bad-text)]" : ""}`}>{r.cogs ? fmt(m, "pct") : "–"}</td>
                  <td className="num">{fmt(rate(r.newOrders, r.orders), "pct")}</td>
                  <td className="num">{r.customers ? fmt(rate(r.repeatCustomers, r.customers), "pct") : "–"}</td>
                  <td className="num">{r.views ? fmt(r.views, "int") : "–"}</td>
                  <td className="num">{r.views ? fmt(rate(r.atc, r.views), "pct") : "–"}</td>
                  <td className="num">{r.inventory == null ? "–" : fmt(r.inventory, "int")}</td>
                </tr>
            ) };
          })} />
        <TableNote>Sales follow Shopify&apos;s sales by product: units are sold minus returned, and a return counts on the day it was refunded. Costs come from Inventory Hub (or what you entered on Costs). &quot;No cost yet&quot; means a product sold with no cost, so its profit is left blank.</TableNote>
      </section>

      <div className="grid gap-6 2xl:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Viewed, added, bought<InfoTip term="productInterest" /></h2>
          <DataTable>
            <thead><tr><th>Product</th><th className="num">Viewed</th><th className="num">Add to cart rate</th><th className="num">View → purchase</th></tr></thead>
            <tbody>
              {shopped.map((p) => {
                const atc = rate(p.atc, p.views), avg = rate(shopped.reduce((s, x) => s + x.atc, 0), shopped.reduce((s, x) => s + x.views, 0));
                return (
                  <tr key={p.productId}>
                    <td className="max-w-[18rem] truncate" title={p.title}><Link className="rec-link" href={productHref({ productId: p.productId, title: p.title })}>{p.title}</Link></td>
                    <td className="num">{fmt(p.views, "int")}</td>
                    <td className={`num ${p.views >= 30 && atc < avg * 0.6 ? "font-semibold text-[var(--bad-text)]" : ""}`}>{fmt(atc, "pct")}</td>
                    <td className="num">{fmt(rate(p.purchases, p.views), "pct")}</td>
                  </tr>
                );
              })}
              {!shopped.length && <tr><td colSpan={4} className="muted">No product views recorded yet.</td></tr>}
            </tbody>
          </DataTable>
        </section>
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">First product a new customer buys<InfoTip term="firstProducts" /></h2>
          <DataTable>
            <thead><tr><th>Product</th><th className="num">New customers</th><th className="num">Came back</th><th className="num">Lifetime sales</th></tr></thead>
            <tbody>
              {firsts.map((r) => (
                <tr key={r.title}><td className="max-w-[18rem] truncate"><Link className="rec-link" href={productHref({ title: r.title })}>{r.title}</Link></td><td className="num">{fmt(r.customers, "int")}</td><td className="num">{fmt(rate(r.returned, r.customers), "pct")}</td><td className="num">{fmt(r.ltv, "money")}</td></tr>
              ))}
            </tbody>
          </DataTable>
          <p className="muted mt-2 text-xs">Products that bring customers back are the best ones to advertise to new people.</p>
        </section>
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Bought together<InfoTip term="boughtTogether" /></h2>
          <DataTable>
            <thead><tr><th>Product</th><th>With</th><th className="num">Orders</th></tr></thead>
            <tbody>
              {pairs.map((p) => <tr key={p.a + p.b}><td className="max-w-[14rem] truncate"><Link className="rec-link" href={productHref({ title: p.a })}>{p.a}</Link></td><td className="max-w-[14rem] truncate"><Link className="rec-link" href={productHref({ title: p.b })}>{p.b}</Link></td><td className="num">{fmt(p.orders, "int")}</td></tr>)}
              {!pairs.length && <tr><td colSpan={3} className="muted">No multi-product orders yet.</td></tr>}
            </tbody>
          </DataTable>
        </section>
      </div>
    </Shell>
  );
}
