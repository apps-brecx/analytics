"use client";
// "What if I priced it at $X": slide the price and see what one unit would leave, the lowest price that still makes
// money, and how many more units a cheaper price would need to sell to make the same profit.
import { useMemo, useState } from "react";
import { InfoTip } from "@/components/ui/InfoTip";
import { Select } from "@/components/ui/Select";
import { breakEvenPrice, simulate, usd, type PerUnit } from "@/lib/product-math";

export type SimItem = { key: string; label: string; p: PerUnit };

const STEPS = [-30, -20, -10, 0, 10, 20];
const pct = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v)}%`;

export function PriceSimulator({ items }: { items: SimItem[] }) {
  const [key, setKey] = useState(items[0]?.key ?? "");
  const [change, setChange] = useState(-10);
  const item = items.find((i) => i.key === key) ?? items[0];
  const p = item?.p;
  const sim = useMemo(() => (p ? simulate(p, change / 100) : null), [p, change]);
  if (!p || !sim || p.units < 1 || p.netPrice <= 0) return <p className="muted text-sm">Not enough sales in these dates to try prices. Pick a longer date range.</p>;
  const paidShare = p.fullPrice > 0 ? p.netPrice / p.fullPrice : 1; // discounts and refunds stay the same share of the price
  const full = (paid: number) => (paidShare > 0 ? paid / paidShare : paid);
  const be = breakEvenPrice(p), beBefore = breakEvenPrice(p, false);
  const better = sim.profit - p.profit;
  const units = sim.unitsFactor;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {items.length > 1 && <Select ariaLabel="Which item" prefix="Item" value={key} onChange={setKey} options={items.map((i) => ({ value: i.key, label: i.label, hint: `${Math.round(i.p.units).toLocaleString()} units` }))} />}
        <div className="seg" role="group" aria-label="Price change">
          {STEPS.map((s) => <button key={s} type="button" className={s === change ? "on" : ""} onClick={() => setChange(s)}>{s === 0 ? "Today" : pct(s)}</button>)}
        </div>
      </div>
      <label className="block">
        <span className="sr-only">Price change</span>
        <input type="range" min={-50} max={50} step={1} value={change} onChange={(e) => setChange(Number(e.target.value))} className="w-full accent-[var(--accent)]" aria-valuetext={`${pct(change)} price`} />
      </label>
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
        <span><span className="muted">Full price </span><b className="tabular-nums">{usd(p.fullPrice)}</b>{change !== 0 && <> → <b className="tabular-nums">{usd(full(sim.price))}</b></>}</span>
        <span><span className="muted">Average price paid </span><b className="tabular-nums">{usd(p.netPrice)}</b>{change !== 0 && <> → <b className="tabular-nums">{usd(sim.price)}</b></>}</span>
        {change !== 0 && <span className="muted">{pct(change)}</span>}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Box label="Profit per unit" value={usd(sim.profit)} tone={sim.profit < 0 ? "bad" : undefined}
          sub={change === 0 ? `${usd(sim.profitBeforeAds)} before ads` : `${better >= 0 ? "up" : "down"} ${usd(Math.abs(better))} from ${usd(p.profit)} today`} />
        <Box label="Margin after ads" value={sim.margin == null ? "–" : `${Math.round(sim.margin * 100)}%`} tone={sim.profit < 0 ? "bad" : undefined}
          sub={change === 0 ? "of the price paid" : `${p.margin == null ? "–" : `${Math.round(p.margin * 100)}%`} today`} />
        <Box label={change < 0 ? "To make the same profit" : change > 0 ? "Same profit with" : "Units sold"}
          value={change === 0 ? Math.round(p.units).toLocaleString() : sim.profit <= 0 ? "Can't" : units == null ? "–" : change < 0 ? `${units >= 10 ? Math.round(units) : units.toFixed(1)}× the units` : `${Math.round((1 - units) * 100)}% fewer units`}
          tone={change !== 0 && sim.profit <= 0 ? "bad" : undefined}
          sub={change === 0 ? "in these dates" : sim.profit <= 0 ? "every unit would lose money" : change < 0 ? `${Math.round((units ?? 0) * p.units).toLocaleString()} units instead of ${Math.round(p.units).toLocaleString()}` : `${Math.round((units ?? 0) * p.units).toLocaleString()} units instead of ${Math.round(p.units).toLocaleString()}`} />
      </div>

      <p className="text-sm">
        <span className="muted">Lowest price that still makes money<InfoTip term="breakEven" />: </span>
        {Number.isFinite(be) && be > 0 ? <><b className="tabular-nums">{usd(be)}</b> paid on average ({usd(full(be))} full price at today&apos;s discount level), {usd(beBefore)} if ads are left out.</> : "–"}
      </p>
      <p className="muted text-xs">Product cost, shipping (one unit on its own) and ad cost per unit stay the same; fees move with the price. It doesn&apos;t guess how many more people would buy at a lower price, it shows how many more you would need.</p>
    </div>
  );
}

function Box({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "bad" }) {
  return (
    <div className="rounded-md border border-[var(--border)] px-3 py-2.5">
      <div className="muted text-xs">{label}</div>
      <div className={`text-[20px] font-semibold tabular-nums leading-tight ${tone === "bad" ? "text-[var(--bad-text)]" : ""}`}>{value}</div>
      {sub && <div className="muted text-xs">{sub}</div>}
    </div>
  );
}
