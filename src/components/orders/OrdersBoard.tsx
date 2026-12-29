"use client";
// The Orders page: every order in the picked dates and sales channels, with its items, a few plain filters,
// and (when a product or promotion is picked) what else was in those orders.
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import React, { Fragment, useCallback, useMemo, useRef, useState } from "react";
import { MoreButton, PAGE_ROWS } from "@/components/ui/MoreRows";
import { Chevron, Popover } from "@/components/ui/Popover";
import { Select } from "@/components/ui/Select";
import { InfoTip } from "@/components/ui/InfoTip";
import { PageSearch } from "@/components/search/PageSearch";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import { channelHref } from "@/lib/marketing-links";
import { BarList, Columns, ShareBar, type BarItem } from "@/components/charts/Bars";
import { ChartCard } from "@/components/charts/ChartCard";
import { Change } from "@/components/Card";
import type { CardDef } from "@/lib/metrics";
import {
  ITEM_BANDS, NO_FILTER, NTH_BANDS, SALE, STORE_TZ, TIME_BANDS, VALUE_BANDS, boughtWith, breakdown, hourLabel, unitsSold, filterOrders, inFocus, isFiltered, isOnSale, linePromos, orderPromos,
  productOptions, promoOptions, searchLabel, totals, type Breakdown, type BreakdownDim, type OrderFilter, type OrderLine, type OrderRow, type ValueBand,
} from "@/lib/order-list";
import { matches, readCell, type ColumnFilter, type FilterCell } from "@/lib/table-filter";
import { ColumnFilterPop, FilterButton } from "@/components/ui/ColumnFilter";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const $ = (v: number) => usd.format(v);
const int = (v: number) => v.toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const ord = (n: number) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
const TZ = STORE_TZ;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" });
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });

/** What the orders list can be sorted by: click a column heading (a second click flips it). Newest first to start. */
type SortCol = "order" | "time" | "customer" | "source" | "items" | "discounts" | "total";
type Sort = { col: SortCol; dir: "asc" | "desc" };
const SORT_VALUE: Record<SortCol, (o: OrderRow) => number | string> = {
  order: (o) => Date.parse(o.at), time: (o) => Date.parse(o.at), customer: (o) => (o.customerName ?? "~").toLowerCase(), source: (o) => (o.sourceLabel ?? "~").toLowerCase(),
  items: (o) => o.units, discounts: (o) => orderPromos(o).join(", ").toLowerCase() || "~", total: (o) => o.total,
};
/** What each column's filter reads. Items offers the product names; Discounts each code or sale. */
const COL_NAME: Record<SortCol, string> = { order: "Order", time: "Time", customer: "Customer", source: "Source", items: "Items", discounts: "Discounts", total: "Total" };
const FILTER_CELL: Record<SortCol, (o: OrderRow, time: (iso: string) => string) => FilterCell> = {
  order: (o) => readCell(`${o.name}\n${o.channel === "online_store" ? "" : o.channelName}`), time: (o, time) => readCell(time(o.at)),
  customer: (o) => readCell(`${o.customerId ? o.customerName ?? "Customer" : "Guest"}\n${o.isNew ? "New" : `${ord(o.nth)} order`} ${o.state ?? ""}`),
  source: (o) => readCell([o.sourceLabel ?? "Not known", ...(o.searches ?? []).map((s) => `${s.paid ? "Paid" : "Organic"} ${searchLabel(s)}`)].join("\n"), [o.sourceLabel ?? "Not known"]), items: (o) => readCell(o.lines.map((l) => l.title).join("\n"), o.lines.map((l) => short(l.title))),
  discounts: (o) => readCell(orderPromos(o).join("\n"), orderPromos(o)), total: (o) => readCell($(o.total)),
};
/** Words sort A to Z first; numbers and times biggest / newest first. */
const FIRST_DIR: Record<SortCol, "asc" | "desc"> = { order: "desc", time: "desc", customer: "asc", source: "asc", items: "desc", discounts: "asc", total: "desc" };

export type StoreFigures = { orders: number; total: number; aov: number; unitsPerOrder: number; newCustomers: number; units: number };

export function OrdersBoard({ rows, codes, keep = "", multiDay = false, initial = NO_FILTER, store, prev }: {
  rows: OrderRow[];
  /** Home's figures for the comparison dates picked at the top (none when comparison is off). */
  prev?: (StoreFigures & { label: string }) | null;
  /** Home's own figures for the same dates and channels (Shopify's sales ledger). Shown when no filter is on, so the two pages always agree. */
  store?: StoreFigures;
  /** Promotion names that are discount codes (the rest are automatic discounts). */
  codes: string[];
  /** The page's query string (dates, model), added to record links so they keep the same filters. */
  keep?: string;
  /** Dates span more than one day: show the date beside each order's time. */
  multiDay?: boolean;
  initial?: OrderFilter;
}) {
  const [f, setF] = useState<OrderFilter>(initial);
  const [sort, setSort] = useState<Sort>({ col: "time", dir: "desc" });
  const [limit, setLimit] = useState(PAGE_ROWS); // orders listed so far; "Show more" adds another page
  const sortBy = (col: SortCol) => setSort((s) => (s.col === col ? { col, dir: s.dir === "asc" ? "desc" : "asc" } : { col, dir: FIRST_DIR[col] }));
  const head = (col: SortCol) => ({
    "data-sortable": "", "data-sort-dir": sort.col === col ? sort.dir : undefined, "aria-sort": sort.col === col ? (sort.dir === "asc" ? "ascending" as const : "descending" as const) : undefined,
    tabIndex: 0, title: "Click to sort", onClick: (e: React.MouseEvent) => { if (!(e.target as Element).closest("a,button,input")) sortBy(col); },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); sortBy(col); } },
  });
  // Filters from the column headings: they narrow the list only, not the figures and charts above it.
  const [cols, setCols] = useState<Partial<Record<SortCol, ColumnFilter>>>({});
  const [filtering, setFiltering] = useState<{ col: SortCol; anchor: { current: HTMLElement } } | null>(null);
  const setCol = (col: SortCol, x: ColumnFilter | null) => setCols((o) => { const n = { ...o }; if (x) n[col] = x; else delete n[col]; return n; });
  const heading = (col: SortCol) => <>{COL_NAME[col]}<FilterButton name={COL_NAME[col]} on={!!cols[col]} onOpen={(el) => setFiltering((o) => (o?.col === col ? null : { col, anchor: { current: el } }))} /></>;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [show, setShow] = useState<"all" | "other" | "only">("all");
  const [allOthers, setAllOthers] = useState(false);
  const set = (p: Partial<OrderFilter>) => { setF((o) => ({ ...o, ...p })); setShow("all"); };

  const codeSet = useMemo(() => new Set(codes), [codes]);
  const products = useMemo(() => productOptions(rows), [rows]);
  const promos = useMemo(() => promoOptions(rows, codeSet), [rows, codeSet]);
  const sources = useMemo(() => {
    const by = new Map<string, { value: string; label: string; n: number }>();
    for (const o of rows) { const k = o.source ?? "none"; const e = by.get(k) ?? { value: k, label: o.sourceLabel ?? "Not known", n: 0 }; e.n++; by.set(k, e); }
    return [...by.values()].sort((a, b) => b.n - a.n);
  }, [rows]);

  const own = useMemo(() => totals(rows), [rows]);
  // Without filters the headline is Home's: it also takes off refunds made in these dates on orders placed earlier.
  const all = useMemo(() => (store ? { ...own, ...store } : own), [own, store]);
  const earlier = store ? Math.round((store.total - own.total) * 100) / 100 : 0;
  const matched = useMemo(() => filterOrders(rows, f), [rows, f]);
  const bw = useMemo(() => boughtWith(matched, f), [matched, f]);
  const time = useCallback((iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", ...(multiDay ? { month: "short", day: "numeric" } : {}) }), [multiDay]);
  const listable = useMemo(() => (bw && show !== "all" ? matched.filter((o) => { const other = o.lines.some((l) => !inFocus(l, f)); return show === "other" ? other : !other; }) : matched), [matched, bw, show, f]);
  const shown = useMemo(() => {
    const by = Object.entries(cols) as [SortCol, ColumnFilter][];
    const r = by.length ? listable.filter((o) => by.every(([c, x]) => matches(FILTER_CELL[c](o, time), x))) : listable;
    const v = SORT_VALUE[sort.col], t = (o: OrderRow) => Date.parse(o.at);
    return [...r].sort((a, b) => {
      const x = v(a), y = v(b);
      const c = typeof x === "number" ? x - (y as number) : String(x).localeCompare(String(y), undefined, { numeric: true });
      return (sort.dir === "asc" ? c : -c) || t(b) - t(a);
    });
  }, [listable, sort, cols, time]);
  const filterCells = useMemo(() => (filtering ? listable.map((o) => FILTER_CELL[filtering.col](o, time)) : []), [filtering, listable, time]);
  const filtered = isFiltered(f);
  const mine = useMemo(() => totals(matched), [matched]);
  const ownUnits = useMemo(() => unitsSold(rows), [rows]);
  const soldAll = store ? store.units : ownUnits;
  // Units Home counts in these dates on orders placed earlier (edits adding items, returns): not on any order listed here.
  const unitsEarlier = soldAll - ownUnits;
  const soldNow = useMemo(() => (filtered ? unitsSold(matched) : soldAll), [filtered, matched, soldAll]);
  const [view, setView] = useState<"orders" | "products">("orders");
  const listRef = useRef<HTMLElement>(null);
  const sum = filtered ? mine : all;

  const focusName = useMemo(() => {
    const names: string[] = [];
    if (f.products.length === 1) names.push(products.find((p) => p.key === f.products[0])?.title ?? "this product");
    else if (f.products.length > 1) names.push(`${f.products.length} products`);
    if (f.promos.length) names.push(f.promos.length === 1 ? f.promos[0] : `${f.promos.length} promotions`);
    return names.join(" with ");
  }, [f.products, f.promos, products]);

  const bd = useMemo(() => {
    const dims: BreakdownDim[] = ["source", "items", "nth", "value", "time", "product"];
    return Object.fromEntries(dims.map((d) => [d, breakdown(rows, f, d)])) as Record<BreakdownDim, Breakdown>;
  }, [rows, f]);
  // The same colours as the Order source chart: the biggest seven sources, then grey.
  const dots = useMemo(() => { const all = bd.source.rows.filter((r) => r.orders > 0); return new Map((all.length > 8 ? all.slice(0, 7) : all).map((r, i) => [r.key, `var(--series-${i + 1})`])); }, [bd]);
  const one = (v: string[]) => (v.length === 1 ? v[0] : null);
  const anyOf = (v: string) => (v === "any" ? null : v);
  const item = (r: Breakdown["rows"][number], base: number): BarItem => ({
    key: r.key, label: r.label, value: r.orders, tip: [`${int(r.orders)} ${r.orders === 1 ? "order" : "orders"} · ${pct(r.orders, base)}`, `${$(r.sales)} sales`],
  });
  const productLink = (() => { const k = one(f.products); const id = k ? bd.product.rows.find((r) => r.key === k)?.productId : null; return id ? `/products/${id}${keep}` : null; })();
  const pills: [string, Partial<OrderFilter>][] = [
    ...(f.items !== "any" ? [[ITEM_BANDS.find((b) => b.value === f.items)?.label ?? f.items, { items: "any" }] as [string, Partial<OrderFilter>]] : []),
    ...(f.nth !== "any" ? [[NTH_BANDS.find((b) => b.value === f.nth)?.label ?? f.nth, { nth: "any" }] as [string, Partial<OrderFilter>]] : []),
    ...(f.time !== "any" ? [[`Placed ${TIME_BANDS.find((b) => b.value === f.time)?.label.toLowerCase() ?? f.time}`, { time: "any" }] as [string, Partial<OrderFilter>]] : []),
  ];

  // Change vs the comparison dates, on the unfiltered headline (the comparison has no per-order filters).
  const vs = (now: number, before: number | undefined, show: (n: number) => string) => (prev && !filtered && before != null ? <><Change def={UP} value={now} prev={before} /> <span className="muted" title={`Compared with ${prev.label}`}>vs {show(before)}</span></> : undefined);

  const toggleRow = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="space-y-4">
      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Kpi label="Orders" v={int(sum.orders)} vs={vs(sum.orders, prev?.orders, int)} of={filtered ? `of ${int(all.orders)} · ${pct(sum.orders, all.orders)}` : undefined} info="Orders placed in these dates in the sales channels picked at the top, the way Shopify counts them. With filters on, the orders that match." />
        <Kpi label="Total sales" v={$(sum.total)} vs={vs(sum.total, prev?.total, $)} of={filtered ? `of ${$(all.total)} · ${pct(sum.total, all.total)}` : earlier ? `after ${$(-earlier)} refunded on earlier orders` : undefined} info="Everything customers were charged: products after discounts, plus shipping and taxes, less refunds made in these dates. The same figure as Home and Shopify's Total sales. With filters on, the orders that match (each with its own refunds in these dates)." />
        <Kpi label="Average order" v={$(sum.aov)} vs={vs(sum.aov, prev?.aov, $)} of={filtered ? `all orders ${$(all.aov)}` : undefined} info="Net sales (products after discounts, before shipping and tax) ÷ orders worth more than $0." />
        <Kpi label="Products sold" v={int(soldNow)} vs={vs(soldNow, prev?.units, int)} of={filtered ? `of ${int(soldAll)} · ${(sum.orders ? soldNow / sum.orders : 0).toFixed(1)} per order` : `${(sum.orders ? soldAll / sum.orders : 0).toFixed(1)} per order${unitsEarlier ? ` · incl. ${int(unitsEarlier)} ${unitsEarlier > 0 ? "added to" : "returned from"} earlier orders` : ""}`}
          info="Units of every product sold in these dates, the way Shopify counts them (net items sold): order edits add units, returns made in these dates take them off. The same figure as Units sold on Home. See them by product under Products, below." />
        <Kpi wide label="New customers" v={int(sum.newCustomers)} vs={vs(sum.newCustomers, prev?.newCustomers, int)} of={`${pct(sum.newCustomers, sum.orders)} of these orders`} info="Orders that were the customer's first order with the store, on any sales channel." />
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <PageSearch value={f.q} onChange={(q) => set({ q })} placeholder="Search orders, products, codes" label="Search these orders" className="w-full sm:w-72" />
        <div className="one-row flex min-w-0 items-center gap-2 md:contents">
        <PickMany label="Product" noun={["product", "products"]} value={f.products} onChange={(products) => set({ products })}
          options={products.map((p) => ({ value: p.key, label: p.title, hint: `${int(p.units)} sold · ${int(p.orders)} orders${p.onSale ? " · sale price" : ""}` }))} search />
        <PickMany label="Promotion" noun={["promotion", "promotions"]} value={f.promos} onChange={(promos) => set({ promos })}
          options={promos.map((p) => ({ value: p.name, label: p.name, hint: `${int(p.orders)} orders · ${p.kind === "sale" ? "marked-down price" : p.kind === "code" ? "discount code" : p.kind === "shipping" ? "shipping discount" : "automatic discount"}` }))} search={promos.length > 8} />
        <div className="seg" role="group" aria-label="Customer">
          {(["all", "new", "returning"] as const).map((w) => <button key={w} type="button" className={f.who === w ? "on" : ""} aria-pressed={f.who === w} onClick={() => set({ who: w })}>{w === "all" ? "All customers" : w === "new" ? "New" : "Returning"}</button>)}
        </div>
        <PickMany label="Source" noun={["source", "sources"]} value={f.sources} onChange={(sources) => set({ sources })}
          options={sources.map((s) => ({ value: s.value, label: s.label, hint: `${int(s.n)} orders` }))} />
        <Select ariaLabel="Order total" prefix="Total" options={VALUE_BANDS} value={f.value} onChange={(v) => set({ value: v as ValueBand })} />
        {pills.map(([label, off]) => <button key={label} type="button" className="btn on" onClick={() => set(off)} title="Remove this filter">{label} <span aria-hidden>×</span></button>)}
        {filtered && <button type="button" className="ui-link text-sm" onClick={() => { setF(NO_FILTER); setShow("all"); }}>Clear filters</button>}
        </div>
      </div>

      {rows.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <ChartCard title="Order source" summary={`${int(bd.source.base)} ${bd.source.base === 1 ? "order" : "orders"}`} foot={<><span>Click a source to show only its orders</span><span className="flex-1" />{one(f.sources) && channelHref(one(f.sources), keep) ? <Link className="lv-link" href={channelHref(one(f.sources), keep)!}>Open its page →</Link> : null}</>} top
            info="Where each order came from: the marketing channel with the biggest share of credit under the attribution model picked at the top. Bar and % = share of these orders.">
            <ShareBar ariaLabel="Orders by source" total={bd.source.base} active={one(f.sources)} onPick={(k) => set({ sources: one(f.sources) === k ? [] : [k] })}
              items={bd.source.rows.map((r) => item(r, bd.source.base))}
              right={(it) => <><span className="bx-cell w-10">{int(it.value)}</span><span className="bx-cell w-10 font-medium">{pct(it.value, bd.source.base)}</span></>} />
          </ChartCard>
          <ChartCard title="Items per order" summary={`avg ${(bd.items.base ? bd.items.rows.reduce((a, r) => a + r.units, 0) / bd.items.base : 0).toFixed(1)} items`} foot="Click a bar to show only those orders"
            info="How many units were on each order (a 6-pack counts as 1). Bars = % of these orders.">
            <Columns ariaLabel="Orders by items per order" active={anyOf(f.items)} onPick={(k) => set({ items: f.items === k ? "any" : k })} fmt={(v) => pct(v, bd.items.base)}
              items={bd.items.rows.map((r) => ({ ...item(r, bd.items.base), tick: r.key }))} />
          </ChartCard>
          <ChartCard title="Customer's order number" summary={`${pct(bd.nth.rows[0]?.orders ?? 0, bd.nth.base)} first orders`} foot="Click a bar to show only those orders"
            info="Which order this was for the customer with the store, counting every sales channel: 1st = a new customer, 2nd = their first reorder, and so on. Guest checkouts count as 1st. Bars = % of these orders.">
            <Columns ariaLabel="Orders by the customer's order number" active={anyOf(f.nth)} onPick={(k) => set({ nth: f.nth === k ? "any" : k, who: "all" })} fmt={(v) => pct(v, bd.nth.base)}
              items={bd.nth.rows.map((r) => ({ ...item(r, bd.nth.base), tick: NTH_TICK[r.key] ?? r.key }))} />
          </ChartCard>
          <ChartCard title="Order value" summary={mostOf(bd.value.rows, VALUE_TICK)} foot="Click a bar to show only those orders"
            info="Orders by their total: what the customer was charged for products after discounts, plus shipping and tax, less refunds in these dates (the Total column). Bars = % of these orders.">
            <Columns ariaLabel="Orders by order value" active={anyOf(f.value)} onPick={(k) => set({ value: (f.value === k ? "any" : k) as ValueBand })} fmt={(v) => pct(v, bd.value.base)}
              items={bd.value.rows.map((r) => ({ ...item(r, bd.value.base), tick: VALUE_TICK[r.key] ?? r.label }))} />
          </ChartCard>
          <ChartCard title="Time of day" summary={busiest(bd.time.rows)} foot="Store time (New York). Click an hour to show only its orders"
            info="Orders placed in each hour of the day, in store time (New York). Hover a bar for its orders and sales.">
            <Columns ariaLabel="Orders by hour of the day" active={anyOf(f.time)} onPick={(k) => set({ time: f.time === k ? "any" : k })} labels="max" ticks={6} fmt={(v) => int(v)}
              items={bd.time.rows.map((r) => ({ ...item(r, bd.time.base), tick: HOUR_TICK[Number(r.key)] }))} />
          </ChartCard>
          <ChartCard title="Top products" summary={`${int(soldNow)} units`} top
            foot={<><button type="button" className="ui-link" onClick={() => { setView("products"); listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>All {int(bd.product.rows.length)} products →</button><span className="flex-1" />{productLink ? <Link className="lv-link truncate" href={productLink}>Open product page →</Link> : <span>Click to show its orders</span>}</>}
            info="Products by units sold in these orders (net items sold, like Shopify). Orders = orders that had it. Sales = what customers paid for it after discounts, less returns, before shipping and tax.">
            <BarList ariaLabel="Top products by units sold" head="Product" cols={["Units", "Orders", "Sales"]} widths={["2.75rem", "3rem", "4.5rem"]} active={one(f.products)} onPick={(k) => set({ products: one(f.products) === k ? [] : [k] })}
              items={bd.product.rows.slice(0, 6).map((r) => ({ key: r.key, label: short(r.label), value: r.units, tip: [r.label], cells: [int(r.units), int(r.orders), $(r.sales)] }))} />
          </ChartCard>
        </div>
      )}

      {bw && (
        <section className="card flush">
          <div className="panel-head">
            <h2 className="section">What else was in these orders<InfoTip text="Orders that have the picked product or promotion, split into orders that had only those items and orders where the customer also added other products. Sales are what customers paid for the items, after discounts, before shipping and tax." label="What else was in these orders" /></h2>
          </div>
          <div className="panel-body space-y-3">
            <p className="text-base leading-relaxed">
              <b>{int(bw.orders)} orders</b> had {f.products.length > 1 ? `the ${focusName} picked` : focusName} ({int(bw.focusUnits)} units, {$(bw.focusSales)}).{" "}
              <b>{int(bw.withOther)} of them ({pct(bw.withOther, bw.orders)})</b> also had other products: {int(bw.otherUnits)} units, <b>{$(bw.otherSales)}</b>.
              {bw.focusSales > 0 && bw.withOther > 0 && <span className="muted"> That is {$(bw.otherSales / bw.focusSales)} of other products for every $1 of {f.products.length ? "these products" : "promotion items"}.</span>}
            </p>
            <div className="seg" role="group" aria-label="Which of these orders to list">
              <button type="button" className={show === "all" ? "on" : ""} onClick={() => setShow("all")}>All {int(bw.orders)}</button>
              <button type="button" className={show === "other" ? "on" : ""} onClick={() => setShow("other")}>Also bought other products · {int(bw.withOther)}</button>
              <button type="button" className={show === "only" ? "on" : ""} onClick={() => setShow("only")}>Only these items · {int(bw.onlyFocus)}</button>
            </div>
          </div>
          {bw.others.length > 0 && (
            <div className="overflow-x-auto border-t border-[var(--border)]">
              <DataTable>
                <thead><tr><th>Other products they added</th><th className="num">Orders</th><th className="num">Units</th><th className="num">Sales</th><th className="num">Share</th></tr></thead>
                <tbody>
                  {(allOthers ? bw.others : bw.others.slice(0, 12)).map((p) => (
                    <tr key={p.key}>
                      <td className="max-w-[26rem] truncate">{p.productId ? <Link className="rec-link" href={`/products/${p.productId}${keep}`}>{p.title}</Link> : p.title}</td>
                      <td className="num">{int(p.orders)}</td><td className="num">{int(p.units)}</td><td className="num">{$(p.sales)}</td><td className="num muted">{pct(p.sales, bw.otherSales)}</td>
                    </tr>
                  ))}
                  {bw.others.length > 12 && <tr><td colSpan={5}><button type="button" className="ui-link text-sm" data-show-all={allOthers ? undefined : ""} onClick={() => setAllOthers(!allOthers)}>{allOthers ? "Show the top 12" : `Show all ${bw.others.length} products`}</button></td></tr>}
                </tbody>
              </DataTable>
            </div>
          )}
        </section>
      )}

      <section ref={listRef} className="card flush min-w-0 scroll-mt-4">
        <div className="panel-head">
          <div className="seg" role="tablist" aria-label="Show orders or products">
            <button type="button" role="tab" aria-selected={view === "orders"} className={view === "orders" ? "on" : ""} onClick={() => setView("orders")}>Orders · {int(shown.length)}</button>
            <button type="button" role="tab" aria-selected={view === "products"} className={view === "products" ? "on" : ""} onClick={() => setView("products")}>Products · {int(bd.product.rows.length)}</button>
          </div>
          {view === "orders" &&
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <button type="button" className="ui-link hidden sm:inline" onClick={() => setOpen(open.size ? new Set() : new Set(shown.map((o) => o.id)))}>{open.size ? "Close all" : "Open all"}</button>
          </div>}
        </div>
        {view === "products" ? <ProductsTable bd={bd.product} keep={keep} unitsEarlier={filtered ? 0 : unitsEarlier} onOrders={(k) => { set({ products: [k] }); setView("orders"); }} /> :
        <div className="overflow-x-auto">
          {/* Sorted here, not by the page-wide table sorter, because opened orders add rows under them. */}
          <DataTable className="ord-table" data-nosort="">
            <thead><tr>
              <th className="sel-cell"><SelectAll kind="order" ids={shown.map((o) => o.id)} /></th>
              <th {...head("order")}>{heading("order")}</th><th {...head("time")}>{heading("time")}</th><th {...head("customer")}>{heading("customer")}</th><th className="hidden lg:table-cell" {...head("source")}>{heading("source")}</th><th {...head("items")}>{heading("items")}</th><th className="hidden md:table-cell" {...head("discounts")}>{heading("discounts")}</th><th className="num" {...head("total")}>{heading("total")}</th>
            </tr></thead>
            <tbody>
              {shown.slice(0, limit).map((o) => {
                const isOpen = open.has(o.id);
                const tags = orderPromos(o);
                const lead = [...o.lines].sort((a, b) => Number(inFocus(b, f)) - Number(inFocus(a, f)) || b.paid - a.paid);
                return (
                  <Fragment key={o.id}>
                    <tr className={`ord-row ${isOpen ? "open" : ""}`} onClick={(e) => { if (!(e.target as Element).closest("a,button,input")) toggleRow(o.id); }}>
                      <td className="sel-cell"><SelectBox kind="order" id={o.id} label={`Select order ${o.name}`} /></td>
                      <td className="whitespace-nowrap">
                        <button type="button" className="ord-caret" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} items in ${o.name}`} onClick={() => toggleRow(o.id)}><Chevron open={isOpen} /></button>
                        <Link className="rec-link font-medium" href={`/orders/${o.id}${keep}`}>{o.name}</Link>
                        {o.channel !== "online_store" && <div className="muted text-xs pl-5">{o.channelName}</div>}
                      </td>
                      <td className="whitespace-nowrap tabular-nums">{multiDay ? <>{day(o.at)}<div className="muted text-xs">{clock(o.at)}</div></> : clock(o.at)}</td>
                      <td className="whitespace-nowrap">
                        <div className="flex items-center gap-2">{o.customerId ? <Link className="rec-link" href={`/customers/${o.customerId}${keep}`}>{o.customerName ?? "Customer"}</Link> : <span className="muted">Guest</span>}
                          {o.isNew ? <span className="tag tag-new">New</span> : <span className="tag">{ord(o.nth)} order</span>}</div>
                        {o.state && <div className="muted text-xs">{o.state}</div>}
                      </td>
                      <td className="hidden max-w-[11rem] whitespace-nowrap lg:table-cell">{o.sourceLabel && <span className="src-dot" style={{ background: dots.get(o.source ?? "") ?? "var(--border-strong)" }} />}{o.sourceLabel ?? <span className="muted">Not known</span>}<Searched o={o} /></td>
                      <td className="ord-items">
                        {lead.slice(0, 2).map((l, i) => <span key={l.key} className={inFocus(l, f) ? "ord-focus" : undefined}>{i > 0 && ", "}{short(l.title)}{l.qty > 1 ? ` ×${l.qty}` : ""}</span>)}
                        {o.units > 1 && <div className="muted text-xs">{lead.length > 2 ? `+ ${lead.length - 2} more · ` : ""}{int(o.units)} items</div>}
                      </td>
                      <td className="hidden md:table-cell">
                        {!tags.length && <span className="muted">–</span>}<div className="flex flex-wrap gap-1">{tags.slice(0, 3).map((t) => <span key={t} className={`tag ${t === SALE ? "ord-sale" : ""}`}>{t}</span>)}{tags.length > 3 && <span className="muted text-xs">+{tags.length - 3}</span>}</div>
                      </td>
                      <td className="num font-medium">{$(o.total)}{o.cancelled ? <div className="muted text-xs font-normal">Cancelled</div> : (o.returns ?? 0) > 0 ? <div className="muted text-xs font-normal">{$(o.returns!)} refunded</div> : null}{o.shippingCost != null && <div className="muted whitespace-nowrap text-xs font-normal" title="What the shipping label cost you">{$(o.shippingCost)} shipping cost</div>}</td>
                    </tr>
                    {isOpen && (
                      <tr className="ord-detail"><td />
                        <td colSpan={7}>
                          <OrderItems o={o} f={f} keep={keep} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!shown.length && <tr><td colSpan={8} className="muted">{rows.length ? <>No orders match these filters.{Object.keys(cols).length > 0 && <> <button type="button" className="ui-link" onClick={() => setCols({})}>Clear column filters</button></>}</> : "No orders in these dates and sales channels."}</td></tr>}
            </tbody>
          </DataTable>
          {Object.keys(cols).length > 0 && shown.length > 0 && <div className="col-note"><span>{int(shown.length)} of {int(listable.length)} orders match.</span><button type="button" className="ui-link" onClick={() => setCols({})}>Clear filters</button></div>}
          {filtering && <ColumnFilterPop key={filtering.col} anchor={filtering.anchor} name={COL_NAME[filtering.col]} cells={filterCells} value={cols[filtering.col] ?? null} shown={shown.length} total={listable.length} onClose={() => setFiltering(null)} onChange={(x) => setCol(filtering.col, x)} sort={sort.col === filtering.col ? sort.dir : null} onSort={(dir) => setSort({ col: filtering.col, dir })} />}
          <MoreButton shown={Math.min(limit, shown.length)} total={shown.length} onMore={() => setLimit(limit + PAGE_ROWS)} />
        </div>}
      </section>
    </div>
  );
}

/** Shorter product names in the one-line item list ("Sugar-Free Pistachio Syrup" -> "SF Pistachio"). */
function short(t: string): string {
  return t.replace(/^Syruvia\s+/i, "").replace(/\bSugar[- ]Free\b/gi, "SF").replace(/\s+Syrup\b(?!\s+Pouch)/i, "").replace(/\s{2,}/g, " ").trim();
}

/** What the buyer searched on Google before this order: the newest search, and how many more there were. */
function Searched({ o }: { o: OrderRow }) {
  const [s, ...more] = o.searches ?? [];
  if (!s) return null;
  return (
    <div className="mt-0.5" title={(o.searches ?? []).map((x) => `${x.paid ? "Paid" : "Organic"}: ${searchLabel(x)}`).join("\n")}>
      <div className="muted truncate text-xs">{s.paid ? "Paid" : "Organic"}: {searchLabel(s)}</div>
      {more.length > 0 && <div className="muted text-xs">{more.length} more {more.length === 1 ? "search" : "searches"}</div>}
    </div>
  );
}

function OrderItems({ o, f, keep }: { o: OrderRow; f: OrderFilter; keep: string }) {
  return (
    <div className="ord-lines">
      <DataTable>
        <thead><tr><th>Product</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Paid</th><th>Discounts</th></tr></thead>
        <tbody>
          {o.lines.map((l: OrderLine) => (
            <tr key={l.key} className={inFocus(l, f) ? "ord-focus-row" : undefined}>
              <td className="min-w-[16rem]">
                {l.productId ? <Link className="rec-link" href={`/products/${l.productId}${keep}`}>{l.title}</Link> : l.title}
                {l.variant && <span className="muted text-xs"> · {l.variant}</span>}
              </td>
              <td className="num">{l.qty}</td>
              <td className="num whitespace-nowrap">{isOnSale(l) && <s className="muted mr-1 text-xs">{$(l.compareAt!)}</s>}{$(l.price)}</td>
              <td className="num font-medium">{l.paid === 0 ? "Free" : $(l.paid)}</td>
              <td><div className="flex flex-wrap gap-1">{linePromos(l).map((p) => <span key={p} className={`tag ${p === SALE ? "ord-sale" : ""}`}>{p}</span>)}</div></td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      <div className="ord-sum">
        <span>Products {$(o.gross)}</span>
        {o.discounts > 0 && <span>Discounts −{$(o.discounts)}</span>}
        <span>Shipping {o.shipping ? $(o.shipping) : "free"}{o.orderPromos.length ? ` (${o.orderPromos.join(", ")})` : ""}</span>
        {o.shippingCost != null && <span>Shipping cost you {$(o.shippingCost)}</span>}
        {o.taxes > 0 && <span>Tax {$(o.taxes)}</span>}
        {(o.returns ?? 0) > 0 && <span>Refunded −{$(o.returns!)}</span>}
        <span className="font-semibold text-[var(--text-primary)]">Total {$(o.total)}</span>
        <span className="flex-1" />
        <Link className="rec-link" href={`/orders/${o.id}${keep}`}>Open order</Link>
        {o.customerId && <Link className="rec-link" href={`/customers/${o.customerId}${keep}`}>Customer</Link>}
      </div>
    </div>
  );
}

const UP = { fmt: "int", good: "up" } as CardDef;

function Kpi({ label, v, vs, of, info, wide = false }: { label: string; v: string; vs?: React.ReactNode; of?: string; info: string; wide?: boolean }) {
  return (
    <div className={`card has-corner px-3.5 py-2.5 ${wide ? "col-span-2 md:col-span-1" : ""}`}>
      <div className="muted label-row text-xs"><span className="lbl">{label}</span><InfoTip corner text={info} label={label} /></div>
      <div className="mt-0.5 kpi-v">{v}</div>
      {vs && <div className="truncate text-xs">{vs}</div>}
      {of && <div className="muted text-xs">{of}</div>}
    </div>
  );
}


/** Every product sold in these orders: units (net items sold), orders, share of orders, sales and average price paid. */
/** Sorted by units to start; click any column heading to sort by it (components/ui/TableSort.tsx). */
function ProductsTable({ bd, keep, unitsEarlier, onOrders }: { bd: Breakdown; keep: string; unitsEarlier: number; onOrders: (key: string) => void }) {
  const rows = [...bd.rows].sort((a, b) => b.units - a.units || b.sales - a.sales);
  const units = rows.reduce((a, r) => a + r.units, 0), sales = Math.round(rows.reduce((a, r) => a + r.sales, 0) * 100) / 100;
  return (
    <div className="overflow-x-auto">
      <DataTable>
        <thead><tr><th>Product</th><th className="num">Units sold</th><th className="num">Orders</th><th className="num">% of orders</th><th className="num">Sales</th><th className="num hidden sm:table-cell">Avg price</th><th className="hidden md:table-cell" /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="max-w-[28rem] truncate">{r.productId ? <Link className="rec-link" href={`/products/${r.productId}${keep}`}>{r.label}</Link> : r.label}</td>
              <td className="num font-medium">{int(r.units)}</td>
              <td className="num">{int(r.orders)}</td>
              <td className="num muted">{pct(r.orders, bd.base)}</td>
              <td className="num">{$(r.sales)}</td>
              <td className="num muted hidden sm:table-cell">{r.units > 0 ? $(r.sales / r.units) : "–"}</td>
              <td className="hidden text-right md:table-cell"><button type="button" className="ui-link text-xs" onClick={() => onOrders(r.key)}>Show orders</button></td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={7} className="muted">No products in these orders.</td></tr>}
        </tbody>
        {rows.length > 0 && <tfoot><tr className="font-medium">
          <td>{int(rows.length)} products{unitsEarlier ? <span className="muted text-xs font-normal"> · plus {int(Math.abs(unitsEarlier))} units {unitsEarlier > 0 ? "added to" : "returned from"} orders placed earlier</span> : null}</td>
          <td className="num">{int(units)}</td><td className="num">{int(bd.base)}</td><td /><td className="num">{$(sales)}</td><td className="hidden sm:table-cell" /><td className="hidden md:table-cell" />
        </tr></tfoot>}
      </DataTable>
    </div>
  );
}

const NTH_TICK: Record<string, string> = { "1": "1st", "2": "2nd", "3": "3rd", "4-5": "4th–5th", "6-9": "6th–9th", "10+": "10th+" };
const VALUE_TICK: Record<string, string> = { lt25: "<$25", "25to50": "$25–50", "50to75": "$50–75", "75to100": "$75–100", "100to150": "$100–150", "150plus": "$150+" };
const HOUR_TICK = Array.from({ length: 24 }, (_, h) => (h === 0 ? "12a" : h === 12 ? "12p" : h < 12 ? `${h}a` : `${h - 12}p`));
function mostOf(rows: { key: string; orders: number }[], ticks: Record<string, string>): string {
  const top = rows.reduce<{ key: string; orders: number } | null>((m, r) => (r.orders > (m?.orders ?? 0) ? r : m), null);
  return top ? `most: ${ticks[top.key] ?? top.key}` : "no orders";
}
function busiest(rows: { key: string; orders: number }[]): string {
  const top = rows.reduce<{ key: string; orders: number } | null>((m, r) => (r.orders > (m?.orders ?? 0) ? r : m), null);
  return top ? `busiest ${hourLabel(Number(top.key))}` : "no orders";
}

type Opt = { value: string; label: string; hint?: string };

/** A button that opens a list of tick boxes (same look as the Sales channels menu), with a search box for long lists. */
function PickMany({ label, noun, options, value, onChange, search = false }: { label: string; noun: [string, string]; options: Opt[]; value: string[]; onChange: (v: string[]) => void; search?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = words.length ? options.filter((o) => { const t = `${o.label} ${o.hint ?? ""}`.toLowerCase(); return words.every((w) => t.includes(w)); }) : options;
  const picked = value.length === 1 ? options.find((o) => o.value === value[0])?.label ?? "1" : value.length ? `${value.length} ${noun[1]}` : "Any";
  const allOn = list.length > 0 && list.every((o) => value.includes(o.value));
  return (
    <>
      <button ref={btn} type="button" className={`input ui-trigger ${open ? "open" : ""} ${value.length ? "on" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${picked}`} onClick={() => { setQ(""); setOpen(!open); }}>
        <span className="muted ui-prefix">{label}</span><span className="max-w-[12rem] truncate font-medium">{picked}</span><Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label={label} className="ui-menu-pop ord-pick">
        {search && <input className="input mb-2 w-full" placeholder={`Find a ${noun[0]}`} aria-label={`Find a ${noun[0]}`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />}
        <div className="mb-1 flex items-center justify-between text-xs">
          <span className="muted">{words.length ? `${list.length} of ${options.length} match` : `${options.length} ${options.length === 1 ? noun[0] : noun[1]} in these orders`}</span>
          <span className="flex gap-2">
            {list.length > 1 && <button type="button" className="ui-link" onClick={() => onChange(allOn ? value.filter((v) => !list.some((o) => o.value === v)) : [...new Set([...value, ...list.map((o) => o.value)])])}>{allOn ? "Untick" : "Tick"} {words.length ? `these ${list.length}` : "all"}</button>}
            {value.length > 0 && <button type="button" className="ui-link" onClick={() => onChange([])}>Clear</button>}
          </span>
        </div>
        <div className="max-h-80 space-y-0.5 overflow-auto">
          {list.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1.5 text-sm hover:bg-[var(--surface-2)]">
              <input type="checkbox" className="mt-0.5" checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{o.label}</span>
                {o.hint && <span className="muted block text-xs">{o.hint}</span>}
              </span>
            </label>
          ))}
          {!list.length && <p className="muted px-1.5 py-2 text-sm">Nothing matches &ldquo;{q}&rdquo;.</p>}
        </div>
        <div className="mt-3 flex justify-end"><button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>Done</button></div>
      </Popover>
    </>
  );
}
