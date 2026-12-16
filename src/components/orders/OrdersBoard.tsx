"use client";
// The Orders page: every order in the picked dates and sales channels, with its items, a few plain filters,
// and (when a product or promotion is picked) what else was in those orders.
import Link from "next/link";
import { Fragment, useMemo, useRef, useState } from "react";
import { Chevron, Popover } from "@/components/ui/Popover";
import { Select } from "@/components/ui/Select";
import { InfoTip } from "@/components/ui/InfoTip";
import { PageSearch } from "@/components/search/PageSearch";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import {
  NO_FILTER, SALE, VALUE_BANDS, boughtWith, filterOrders, inFocus, isFiltered, isOnSale, linePromos, orderPromos, productKey,
  productOptions, promoOptions, totals, type OrderFilter, type OrderLine, type OrderRow, type ValueBand,
} from "@/lib/order-list";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const $ = (v: number) => usd.format(v);
const int = (v: number) => v.toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const ord = (n: number) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
const TZ = "America/New_York";

type Sort = "new" | "old" | "total" | "items";
const SORTS: { value: Sort; label: string }[] = [
  { value: "new", label: "Newest first" },
  { value: "old", label: "Oldest first" },
  { value: "total", label: "Biggest total" },
  { value: "items", label: "Most items" },
];

export type StoreFigures = { orders: number; total: number; aov: number; unitsPerOrder: number; newCustomers: number };

export function OrdersBoard({ rows, codes, keep = "", multiDay = false, initial = NO_FILTER, store }: {
  rows: OrderRow[];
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
  const [sort, setSort] = useState<Sort>("new");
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
  const shown = useMemo(() => {
    let r = matched;
    if (bw && show !== "all") r = r.filter((o) => { const other = o.lines.some((l) => !inFocus(l, f)); return show === "other" ? other : !other; });
    const t = (o: OrderRow) => Date.parse(o.at);
    return [...r].sort((a, b) => sort === "old" ? t(a) - t(b) : sort === "total" ? b.total - a.total : sort === "items" ? b.units - a.units : t(b) - t(a));
  }, [matched, bw, show, f, sort]);
  const filtered = isFiltered(f);
  const mine = useMemo(() => totals(matched), [matched]);
  const sum = filtered ? mine : all;

  const focusName = useMemo(() => {
    const names: string[] = [];
    if (f.products.length === 1) names.push(products.find((p) => p.key === f.products[0])?.title ?? "this product");
    else if (f.products.length > 1) names.push(`${f.products.length} products`);
    if (f.promos.length) names.push(f.promos.length === 1 ? f.promos[0] : `${f.promos.length} promotions`);
    return names.join(" with ");
  }, [f.products, f.promos, products]);

  const toggleRow = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const time = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", ...(multiDay ? { month: "short", day: "numeric" } : {}) });

  return (
    <div className="space-y-4">
      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Kpi label="Orders" v={int(sum.orders)} of={filtered ? `of ${int(all.orders)} · ${pct(sum.orders, all.orders)}` : undefined} info="Orders placed in these dates in the sales channels picked at the top, the way Shopify counts them. With filters on, the orders that match." />
        <Kpi label="Total sales" v={$(sum.total)} of={filtered ? `of ${$(all.total)} · ${pct(sum.total, all.total)}` : earlier ? `after ${$(-earlier)} refunded on earlier orders` : undefined} info="Everything customers were charged: products after discounts, plus shipping and taxes, less refunds made in these dates. The same figure as Home and Shopify's Total sales. With filters on, the orders that match (each with its own refunds in these dates)." />
        <Kpi label="Average order" v={$(sum.aov)} of={filtered ? `all orders ${$(all.aov)}` : undefined} info="Net sales (products after discounts, before shipping and tax) ÷ orders worth more than $0." />
        <Kpi label="Items per order" v={sum.unitsPerOrder.toFixed(1)} of={filtered ? `all orders ${all.unitsPerOrder.toFixed(1)}` : undefined} info="Units on these orders ÷ orders." />
        <Kpi wide label="New customers" v={int(sum.newCustomers)} of={`${pct(sum.newCustomers, sum.orders)} of these orders`} info="Orders that were the customer's first order with the store, on any sales channel." />
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <PageSearch value={f.q} onChange={(q) => set({ q })} placeholder="Search orders, products, codes" label="Search these orders" className="w-full sm:w-72" />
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
        {filtered && <button type="button" className="ui-link text-sm" onClick={() => { setF(NO_FILTER); setShow("all"); }}>Clear filters</button>}
      </div>

      {bw && (
        <section className="card flush">
          <div className="panel-head">
            <h2 className="section">What else was in these orders<InfoTip text="Orders that have the picked product or promotion, split into orders that had only those items and orders where the customer also added other products. Sales are what customers paid for the items, after discounts, before shipping and tax." label="What else was in these orders" /></h2>
          </div>
          <div className="panel-body space-y-3">
            <p className="text-[15px] leading-relaxed">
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
              <table className="data">
                <thead><tr><th>Other products they added</th><th className="num">Orders</th><th className="num">Units</th><th className="num">Sales</th><th className="num">Share</th></tr></thead>
                <tbody>
                  {(allOthers ? bw.others : bw.others.slice(0, 12)).map((p) => (
                    <tr key={p.key}>
                      <td className="max-w-[26rem] truncate">{p.productId ? <Link className="rec-link" href={`/products/${p.productId}${keep}`}>{p.title}</Link> : p.title}</td>
                      <td className="num">{int(p.orders)}</td><td className="num">{int(p.units)}</td><td className="num">{$(p.sales)}</td><td className="num muted">{pct(p.sales, bw.otherSales)}</td>
                    </tr>
                  ))}
                  {bw.others.length > 12 && <tr><td colSpan={5}><button type="button" className="ui-link text-sm" onClick={() => setAllOthers(!allOthers)}>{allOthers ? "Show the top 12" : `Show all ${bw.others.length} products`}</button></td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section className="card flush min-w-0">
        <div className="panel-head">
          <h2 className="section">{int(shown.length)} {shown.length === 1 ? "order" : "orders"}</h2>
          <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <button type="button" className="ui-link hidden sm:inline" onClick={() => setOpen(open.size ? new Set() : new Set(shown.map((o) => o.id)))}>{open.size ? "Close all" : "Open all"}</button>
            <Select ariaLabel="Sort orders" prefix="Sort" options={SORTS} value={sort} onChange={(v) => setSort(v as Sort)} />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="data ord-table">
            <thead><tr>
              <th className="w-8"><SelectAll kind="order" ids={shown.map((o) => o.id)} /></th>
              <th>Order</th><th>Time</th><th>Customer</th><th className="hidden lg:table-cell">Source</th><th>Items</th><th className="hidden md:table-cell">Discounts</th><th className="num">Total</th>
            </tr></thead>
            <tbody>
              {shown.map((o) => {
                const isOpen = open.has(o.id);
                const tags = orderPromos(o);
                const lead = [...o.lines].sort((a, b) => Number(inFocus(b, f)) - Number(inFocus(a, f)) || b.paid - a.paid);
                return (
                  <Fragment key={o.id}>
                    <tr className={`ord-row ${isOpen ? "open" : ""}`} onClick={(e) => { if (!(e.target as Element).closest("a,button,input")) toggleRow(o.id); }}>
                      <td><SelectBox kind="order" id={o.id} label={`Select order ${o.name}`} /></td>
                      <td className="whitespace-nowrap">
                        <button type="button" className="ord-caret" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} items in ${o.name}`} onClick={() => toggleRow(o.id)}><Chevron open={isOpen} /></button>
                        <Link className="rec-link font-medium" href={`/orders/${o.id}${keep}`}>{o.name}</Link>
                        {o.channel !== "online_store" && <div className="muted text-xs pl-5">{o.channelName}</div>}
                      </td>
                      <td className="whitespace-nowrap tabular-nums">{time(o.at)}</td>
                      <td className="whitespace-nowrap">
                        {o.customerId ? <Link className="rec-link" href={`/customers/${o.customerId}${keep}`}>{o.customerName ?? "Customer"}</Link> : <span className="muted">Guest</span>}
                        <div className="muted text-xs">{o.isNew ? <span className="ord-new">New</span> : `${ord(o.nth)} order`}{o.state ? ` · ${o.state}` : ""}</div>
                      </td>
                      <td className="hidden whitespace-nowrap lg:table-cell">{o.sourceLabel ?? <span className="muted">Not known</span>}</td>
                      <td className="ord-items">
                        <span className="font-medium">{int(o.units)} {o.units === 1 ? "item" : "items"}</span>
                        <span className="muted"> · </span>
                        {lead.slice(0, 2).map((l, i) => <span key={l.key} className={inFocus(l, f) ? "ord-focus" : undefined}>{i > 0 && ", "}{short(l.title)}{l.qty > 1 ? ` ×${l.qty}` : ""}</span>)}
                        {lead.length > 2 && <span className="muted">, +{lead.length - 2} more</span>}
                      </td>
                      <td className="hidden md:table-cell">
                        <div className="flex flex-wrap gap-1">{tags.slice(0, 3).map((t) => <span key={t} className={`chip ${t === SALE ? "ord-sale" : ""}`}>{t}</span>)}{tags.length > 3 && <span className="muted text-xs">+{tags.length - 3}</span>}</div>
                      </td>
                      <td className="num font-medium">{$(o.total)}{o.cancelled ? <div className="muted text-xs font-normal">Cancelled</div> : (o.returns ?? 0) > 0 ? <div className="muted text-xs font-normal">{$(o.returns!)} refunded</div> : null}</td>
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
              {!shown.length && <tr><td colSpan={8} className="muted">{rows.length ? "No orders match these filters." : "No orders in these dates and sales channels."}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** Shorter product names in the one-line item list ("Sugar-Free Pistachio Syrup" -> "SF Pistachio"). */
function short(t: string): string {
  return t.replace(/^Syruvia\s+/i, "").replace(/\bSugar[- ]Free\b/gi, "SF").replace(/\s+Syrup\b(?!\s+Pouch)/i, "").replace(/\s{2,}/g, " ").trim();
}

function OrderItems({ o, f, keep }: { o: OrderRow; f: OrderFilter; keep: string }) {
  return (
    <div className="ord-lines">
      <table className="data">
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
              <td><div className="flex flex-wrap gap-1">{linePromos(l).map((p) => <span key={p} className={`chip ${p === SALE ? "ord-sale" : ""}`}>{p}</span>)}</div></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ord-sum">
        <span>Products {$(o.gross)}</span>
        {o.discounts > 0 && <span>Discounts −{$(o.discounts)}</span>}
        <span>Shipping {o.shipping ? $(o.shipping) : "free"}{o.orderPromos.length ? ` (${o.orderPromos.join(", ")})` : ""}</span>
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

function Kpi({ label, v, of, info, wide = false }: { label: string; v: string; of?: string; info: string; wide?: boolean }) {
  return (
    <div className={`card has-corner px-3.5 py-2.5 ${wide ? "col-span-2 md:col-span-1" : ""}`}>
      <div className="muted label-row text-xs"><span className="lbl">{label}</span><InfoTip corner text={info} label={label} /></div>
      <div className="mt-0.5 text-xl font-semibold tabular-nums tracking-[-0.01em]">{v}</div>
      {of && <div className="muted text-xs">{of}</div>}
    </div>
  );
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
      <button ref={btn} type="button" className={`input ui-trigger ${open ? "open" : ""} ${value.length ? "ord-on" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${picked}`} onClick={() => { setQ(""); setOpen(!open); }}>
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
