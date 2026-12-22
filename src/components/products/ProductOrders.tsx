"use client";
// Product page, Orders tab: how people buy this product, as click-to-filter breakdowns over every order with it in the
// header dates and sales channels, a chart by day, and the matching orders. Click a bar to keep only those orders
// (every other card and the list follow); click it again to undo.
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { useMemo, useState } from "react";
import { BarList, Columns, ShareBar, type BarItem } from "@/components/charts/Bars";
import { ChartCard } from "@/components/charts/ChartCard";
import { TrendChart } from "@/components/TrendChart";
import { channelHref } from "@/lib/marketing-links";
import { SALE, type OrderRow } from "@/lib/order-list";
import {
  GAP_BANDS, NO_PROMO, byDay, daysSince, facet, focusSales, focusUnits, hasOther, isFocus, orderFacts, pickOrders,
  type Dim, type Facet, type FacetRow, type Picks,
} from "@/lib/product-orders";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const $ = (v: number) => usd.format(v);
const int = (v: number) => Math.round(v).toLocaleString("en-US");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const ord = (n: number) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
const NTH_TICK: Record<string, string> = { "1": "1st", "2": "2nd", "3": "3rd", "4-5": "4th–5th", "6-9": "6th–9th", "10+": "10th+" };
const VALUE_TICK: Record<string, string> = { lt25: "<$25", "25to50": "$25–50", "50to75": "$50–75", "75to100": "$75–100", "100to150": "$100–150", "150plus": "$150+" };
const HOUR_TICK = Array.from({ length: 24 }, (_, h) => (h === 0 ? "12a" : h === 12 ? "12p" : h < 12 ? `${h}a` : `${h - 12}p`));
const hourName = (h: number) => { const f = (x: number) => (x === 0 ? "12 AM" : x === 12 ? "12 PM" : x < 12 ? `${x} AM` : `${x - 12} PM`); return `${f(h)} to ${f((h + 1) % 24)}`; };
const PAGE = 50;
const short = (t: string) => t.replace(/^Sugar[- ]Free /i, "SF ").replace(/ (Coffee )?Syrup$/i, "");

/** Which pick a card's label shows in the "Showing only" row. */
const PICK_NAME: Record<Dim, string> = {
  qty: "Units in the order", alone: "In the order", again: "Buyer", gap: "Since last time", freq: "Times in these dates", nth: "Customer's order",
  source: "Source", value: "Order value", weekday: "Day", time: "Hour", channel: "Sales channel", promo: "Discount", with: "Bought with", state: "State",
};

export function ProductOrders({ rows, days, keep = "", multiDay }: {
  rows: OrderRow[];
  /** Every store day in the header dates, for the chart. */
  days: string[];
  /** The page's query string (dates, model), added to record links. */
  keep?: string;
  multiDay: boolean;
}) {
  const [picks, setPicks] = useState<Picks>({});
  const [shown, setShown] = useState(PAGE);
  const pick = (d: Dim) => (k: string) => { setPicks((p) => ({ ...p, [d]: p[d] === k ? undefined : k })); setShown(PAGE); };
  const matched = useMemo(() => pickOrders(rows, picks), [rows, picks]);
  const fx = useMemo(() => Object.fromEntries((["qty", "alone", "again", "gap", "freq", "nth", "source", "value", "weekday", "time", "channel", "promo", "with", "state"] as Dim[]).map((d) => [d, facet(rows, picks, d)])) as Record<Dim, Facet>, [rows, picks]);
  const facts = useMemo(() => orderFacts(matched), [matched]);
  const series = useMemo(() => byDay(matched, days), [matched, days]);
  const list = useMemo(() => [...matched].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [matched]);
  const on = (Object.entries(picks) as [Dim, string | undefined][]).filter(([, v]) => v != null) as [Dim, string][];
  const labelOf = (d: Dim, k: string) => fx[d].rows.find((r) => r.key === k)?.label ?? k;

  if (!rows.length) return <p className="muted text-sm">No orders with this product in these dates and sales channels. Pick other dates at the top.</p>;

  const item = (r: FacetRow, base: number, what: "orders" | "buyers" = "orders"): BarItem => {
    const v = what === "buyers" ? r.buyers ?? 0 : r.orders;
    return { key: r.key, label: r.label, value: v, tip: [`${int(v)} ${what === "buyers" ? (v === 1 ? "buyer" : "buyers") : v === 1 ? "order" : "orders"} · ${pct(v, base)}`, `${int(r.units)} units · ${$(r.sales)}`] };
  };
  const most = (f: Facet, tick: (r: FacetRow) => string) => { const t = f.rows.reduce<FacetRow | null>((m, r) => (r.orders > (m?.orders ?? 0) ? r : m), null); return t ? `most: ${tick(t)}` : "no orders"; };
  const share = (f: Facet, key: string) => pct(f.rows.find((r) => r.key === key)?.orders ?? 0, f.base);
  const buyersTotal = fx.freq.rows.reduce((a, r) => a + (r.buyers ?? 0), 0);
  const repeatBuyers = fx.freq.rows.filter((r) => r.key !== "1").reduce((a, r) => a + (r.buyers ?? 0), 0);
  const time = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", ...(multiDay ? { month: "short", day: "numeric" } : {}) });
  const src = picks.source && channelHref(picks.source, keep);

  return (
    <div className="space-y-4">
      {on.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="muted">Showing only</span>
          {on.map(([d, k]) => <button key={d} type="button" className="lv-filter" onClick={() => pick(d)(k)} title="Remove this filter">{PICK_NAME[d]}: {d === "time" ? hourName(Number(k)) : labelOf(d, k)} <span aria-hidden>×</span></button>)}
          <button type="button" className="ui-link" onClick={() => { setPicks({}); setShown(PAGE); }}>Clear filters</button>
          <span className="muted">· {int(facts.orders)} of {int(rows.length)} orders, {int(facts.units)} units, {$(facts.sales)}</span>
        </div>
      )}

      <section className="card p-4">
        <div className="mb-2 flex items-baseline justify-between"><h2 className="section">Orders with it by day</h2><span className="muted text-xs">{int(facts.orders)} orders · {int(facts.units)} units</span></div>
        <TrendChart data={series} fmt="int" series={[{ key: "orders", label: "Orders", color: "var(--series-1)" }, { key: "units", label: "Units", color: "var(--series-2)" }]} height={190} />
      </section>

      <h2 className="section !mt-6">How people buy it</h2>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <ChartCard title="How many in one order" summary={`avg ${facts.unitsPerOrder.toFixed(2)} units`} foot="Click a bar to show only those orders"
          info="Units of this product on each order (a 3-pack counts as 1 unit), before returns. Bars = % of the orders with it.">
          <Columns ariaLabel="Orders by units of this product" active={picks.qty} onPick={pick("qty")} fmt={(v) => pct(v, fx.qty.base)} items={fx.qty.rows.map((r) => ({ ...item(r, fx.qty.base), tick: r.tick ?? r.key }))} />
        </ChartCard>
        <ChartCard title="Alone or with other products" summary={`${share(fx.alone, "with")} with other things`} top foot="Click a part to show only those orders"
          info="Orders where this was the only product, and orders where the customer bought other products too. See which ones under Bought with.">
          <ShareBar ariaLabel="Alone or with other products" total={fx.alone.base} active={picks.alone} onPick={pick("alone")} items={fx.alone.rows.map((r) => item(r, fx.alone.base))}
            right={(it) => <><span className="bx-cell w-10">{int(it.value)}</span><span className="bx-cell w-10 font-medium">{pct(it.value, fx.alone.base)}</span></>} />
        </ChartCard>
        <ChartCard title="First time or again" summary={`${share(fx.again, "again")} bought it before`} top foot="Click a part to show only those orders"
          info="Whether the customer had bought this product before this order (any time on record, picked sales channels, not cancelled). Guest checkouts have no customer record, so we can't tell.">
          <ShareBar ariaLabel="First time or bought before" total={fx.again.base} active={picks.again} onPick={pick("again")} items={fx.again.rows.map((r) => item(r, fx.again.base))}
            right={(it) => <><span className="bx-cell w-10">{int(it.value)}</span><span className="bx-cell w-10 font-medium">{pct(it.value, fx.again.base)}</span></>} />
        </ChartCard>
        <ChartCard title="Days since they last bought it" summary={facts.medianGap != null ? `usually ${Math.round(facts.medianGap)} days` : `${int(fx.gap.base)} repeat orders`} foot="Repeat orders only. Click a bar to show those orders"
          info="For people buying it again: days since their previous order with it. The summary is the middle value. Shows how long it lasts before they come back for more.">
          <Columns ariaLabel="Repeat orders by days since last time" active={picks.gap} onPick={pick("gap")} fmt={(v) => pct(v, fx.gap.base)} items={fx.gap.rows.map((r) => ({ ...item(r, fx.gap.base), tick: r.tick ?? GAP_BANDS.find((b) => b.key === r.key)?.tick }))} />
        </ChartCard>
        <ChartCard title="Times each buyer ordered it" summary={`${pct(repeatBuyers, buyersTotal)} of ${int(buyersTotal)} buyers more than once`} foot="In these dates. Click a bar to show those buyers' orders"
          info="How many orders with this product each person placed in these dates. Bars = % of buyers (a guest checkout counts as one buyer with one order).">
          <Columns ariaLabel="Buyers by orders with it in these dates" active={picks.freq} onPick={pick("freq")} fmt={(v) => pct(v, buyersTotal)} items={fx.freq.rows.map((r) => ({ ...item(r, buyersTotal, "buyers"), tick: r.tick }))} />
        </ChartCard>
        <ChartCard title="Customer's order number" summary={`${share(fx.nth, "1")} first orders`} foot="Click a bar to show only those orders"
          info="Which order this was for the customer with the whole store (every sales channel): 1st = a new customer. Guest checkouts count as 1st. Bars = % of the orders with it.">
          <Columns ariaLabel="Orders by the customer's order number" active={picks.nth} onPick={pick("nth")} fmt={(v) => pct(v, fx.nth.base)} items={fx.nth.rows.map((r) => ({ ...item(r, fx.nth.base), tick: NTH_TICK[r.key] ?? r.key }))} />
        </ChartCard>
        <ChartCard title="Order source" summary={`${int(fx.source.base)} orders`} top foot={<><span>Click a source to show only its orders</span><span className="flex-1" />{src ? <Link className="lv-link" href={src}>Open its page →</Link> : null}</>}
          info="Where each order came from: the marketing channel with the biggest share of credit under the attribution model picked at the top.">
          <ShareBar ariaLabel="Orders by source" total={fx.source.base} active={picks.source} onPick={pick("source")} items={fx.source.rows.map((r) => item(r, fx.source.base))}
            right={(it) => <><span className="bx-cell w-10">{int(it.value)}</span><span className="bx-cell w-10 font-medium">{pct(it.value, fx.source.base)}</span></>} />
        </ChartCard>
        <ChartCard title="Discounts on it" summary={`${share(fx.promo, NO_PROMO)} at full price`} top foot="Click a row to show only those orders"
          info="The discounts on this product's lines: discount codes, automatic discounts, and Sale price (sold below its compare-at price). An order with two discounts shows under both.">
          <BarList ariaLabel="Orders by discount on this product" head="Discount" cols={["Orders", "Units", "Sales"]} widths={["3rem", "3rem", "4.75rem"]} active={picks.promo} onPick={pick("promo")}
            items={fx.promo.rows.slice(0, 8).map((r) => ({ ...item(r, fx.promo.base), cells: [int(r.orders), int(r.units), $(r.sales)] }))} />
        </ChartCard>
        <ChartCard title="Bought with" summary={`${int(fx.with.rows.length)} other products`} top foot="Click a product to show orders that had both"
          info="Other products in the same orders. Units and Sales here are the other product's, in these orders.">
          {fx.with.rows.length ? <BarList ariaLabel="Products bought in the same orders" head="Product" cols={["Orders", "Units", "Sales"]} widths={["3rem", "3rem", "4.75rem"]} active={picks.with} onPick={pick("with")}
            items={fx.with.rows.slice(0, 8).map((r) => ({ ...item(r, fx.with.base), label: short(r.label), tip: [r.label, `${int(r.orders)} orders · ${pct(r.orders, fx.with.base)}`], cells: [int(r.orders), int(r.units), $(r.sales)] }))} />
            : <p className="muted text-sm">Always bought on its own in these orders.</p>}
        </ChartCard>
        <ChartCard title="Day of the week" summary={most(fx.weekday, (r) => r.label)} foot="Store time (New York). Click a bar to show those orders"
          info="Orders with it by the day of the week they were placed, in store time (New York).">
          <Columns ariaLabel="Orders by day of the week" active={picks.weekday} onPick={pick("weekday")} fmt={(v) => int(v)} items={fx.weekday.rows.map((r) => ({ ...item(r, fx.weekday.base), tick: r.tick }))} />
        </ChartCard>
        <ChartCard title="Time of day" summary={most(fx.time, (r) => hourName(Number(r.key)))} foot="Store time (New York). Click an hour to show its orders"
          info="Orders with it placed in each hour of the day, in store time (New York).">
          <Columns ariaLabel="Orders by hour of the day" active={picks.time} onPick={pick("time")} labels="max" ticks={6} fmt={(v) => int(v)}
            items={fx.time.rows.map((r) => ({ ...item(r, fx.time.base), label: hourName(Number(r.key)), tick: HOUR_TICK[Number(r.key)] }))} />
        </ChartCard>
        <ChartCard title="Order value" summary={most(fx.value, (r) => VALUE_TICK[r.key] ?? r.label)} foot="The whole order. Click a bar to show those orders"
          info="The whole order's total (every product after discounts, plus shipping and tax, less refunds in these dates). Shows whether it sells in small or big baskets.">
          <Columns ariaLabel="Orders by order value" active={picks.value} onPick={pick("value")} fmt={(v) => pct(v, fx.value.base)} items={fx.value.rows.map((r) => ({ ...item(r, fx.value.base), tick: VALUE_TICK[r.key] ?? r.label }))} />
        </ChartCard>
        <ChartCard title="Sales channel" summary={`${int(fx.channel.rows.length)} ${fx.channel.rows.length === 1 ? "channel" : "channels"}`} top foot="Only the sales channels picked at the top"
          info="Where the order was placed: Online Store, Shop, marketplaces and so on.">
          <BarList ariaLabel="Orders by sales channel" head="Sales channel" cols={["Orders", "Units", "Sales"]} widths={["3rem", "3rem", "4.75rem"]} active={picks.channel} onPick={pick("channel")}
            items={fx.channel.rows.slice(0, 8).map((r) => ({ ...item(r, fx.channel.base), cells: [int(r.orders), int(r.units), $(r.sales)] }))} />
        </ChartCard>
        <ChartCard title="Where it ships" summary={`${int(fx.state.rows.filter((r) => r.key !== "none").length)} states`} top foot="Shipping address state. Click a row to show those orders"
          info="Orders with it by the state on the shipping address.">
          <BarList ariaLabel="Orders by state" head="State" cols={["Orders", "Units", "Sales"]} widths={["3rem", "3rem", "4.75rem"]} active={picks.state} onPick={pick("state")}
            items={fx.state.rows.slice(0, 8).map((r) => ({ ...item(r, fx.state.base), cells: [int(r.orders), int(r.units), $(r.sales)] }))} />
        </ChartCard>
      </div>

      <section className="card flush overflow-x-auto">
        <div className="panel-head"><h2 className="section">Orders with it</h2><span className="muted text-xs">{int(list.length)} {list.length === 1 ? "order" : "orders"} · newest first</span></div>
        <DataTable>
          <thead><tr><th>Order</th><th>{multiDay ? "Placed" : "Time"}</th><th>Customer</th><th>Bought it</th><th className="num">Units</th><th className="num">Paid for it</th><th className="hidden lg:table-cell">Also in the order</th><th className="hidden md:table-cell">Source</th><th className="num">Order total</th></tr></thead>
          <tbody>
            {list.slice(0, shown).map((o) => {
              const d = daysSince(o), others = o.lines.filter((l) => !isFocus(l) && (l.price > 0 || l.paid > 0));
              const promos = [...new Set(o.lines.filter(isFocus).flatMap((l) => [...(l.compareAt != null && l.compareAt > l.price + 0.004 ? [SALE] : []), ...l.promos]))];
              return (
                <tr key={o.id}>
                  <td className="whitespace-nowrap"><Link className="rec-link font-medium" href={`/orders/${o.id}${keep}`}>{o.name}</Link>{o.channel !== "online_store" && <div className="muted text-xs">{o.channelName}</div>}</td>
                  <td className="whitespace-nowrap tabular-nums">{time(o.at)}</td>
                  <td className="whitespace-nowrap">
                    {o.customerId ? <Link className="rec-link" href={`/customers/${o.customerId}${keep}`}>{o.customerName ?? "Customer"}</Link> : <span className="muted">Guest</span>}
                    <span className={`tag ml-2 ${o.isNew ? "tag-new" : ""}`}>{o.isNew ? "New" : `${ord(o.nth)} order`}</span>
                    {o.state && <div className="muted text-xs">{o.state}</div>}
                  </td>
                  <td className="whitespace-nowrap">{!o.customerId ? <span className="muted">–</span> : (o.timesBefore ?? 0) > 0 ? <>{ord((o.timesBefore ?? 0) + 1)} time{d != null && <div className="muted text-xs">{Math.round(d)} days after last</div>}</> : "First time"}</td>
                  <td className="num">{int(focusUnits(o))}</td>
                  <td className="num">{$(focusSales(o))}{promos.length > 0 && <div className="muted max-w-[9rem] truncate text-xs" title={promos.join(", ")}>{promos[0]}{promos.length > 1 ? ` +${promos.length - 1}` : ""}</div>}</td>
                  <td className="hidden max-w-[16rem] truncate lg:table-cell" title={others.map((l) => `${l.title}${l.qty > 1 ? ` ×${l.qty}` : ""}`).join("\n")}>{hasOther(o) ? <>{others.slice(0, 2).map((l) => `${short(l.title)}${l.qty > 1 ? ` ×${l.qty}` : ""}`).join(", ")}{others.length > 2 && <span className="muted">, +{others.length - 2} more</span>}</> : <span className="muted">Nothing else</span>}</td>
                  <td className="hidden whitespace-nowrap md:table-cell">{o.sourceLabel ?? <span className="muted">Not known</span>}</td>
                  <td className="num font-medium">{$(o.total)}{o.cancelled ? <div className="muted text-xs font-normal">Cancelled</div> : (o.returns ?? 0) > 0 ? <div className="muted text-xs font-normal">{$(o.returns!)} refunded</div> : null}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={9} className="muted">No orders match these filters.</td></tr>}
          </tbody>
        </DataTable>
        {list.length > shown && <div className="bx-foot"><button type="button" className="ui-link" onClick={() => setShown((s) => s + PAGE * 2)}>{list.length - shown > PAGE * 2 ? `Show ${int(PAGE * 2)} more (${int(list.length - shown)} left)` : `Show the other ${int(list.length - shown)}`}</button></div>}
      </section>
    </div>
  );
}
