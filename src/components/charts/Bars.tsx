"use client";
// Small clickable charts for breakdown cards: columns (counts over ordered buckets, e.g. hours or price bands),
// a ranked bar list (top products, top pages) and a share bar (parts of a whole, e.g. order sources).
// Plain HTML so every mark is a button: clicking one picks it (the page filters), clicking it again un-picks.
// Shared look: .bx-* in globals.css. Single series = --series-1; a share bar uses --series-1..8 in fixed order.
import { useState, type ReactNode } from "react";

export type BarItem = {
  key: string;
  /** Full name, shown in the tooltip and list rows. */
  label: string;
  /** Short axis label for columns ("9a", "$25–50"). */
  tick?: string;
  value: number;
  /** Tooltip lines under the name, e.g. ["12 orders · 18%", "$540.20 sales"]. */
  tip?: string[];
};

type Pick = { active?: string | null; onPick?: (key: string) => void };

function Tip({ item, show }: { item: BarItem; show: boolean }) {
  if (!show) return null;
  return (
    <span className="bx-tip" role="tooltip">
      <b>{item.label}</b>
      {item.tip?.map((t) => <span key={t}>{t}</span>)}
    </span>
  );
}

/**
 * Vertical columns over ordered buckets (hours of the day, items per order, price bands). `labels` picks which
 * columns print their value on top: "all" for a few columns, "max" for many (24 hours), "none".
 */
export function Columns({ items, active, onPick, fmt = (v) => String(v), labels = "all", ticks = "all", height = 132, ariaLabel }: Pick & {
  items: BarItem[]; fmt?: (v: number) => string; labels?: "all" | "max" | "none"; ticks?: "all" | number; height?: number; ariaLabel: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const max = Math.max(0, ...items.map((i) => i.value));
  const top = max || 1;
  return (
    <div className="bx-cols" role="group" aria-label={ariaLabel}>
      <div className="bx-plot" style={{ height }}>
        {items.map((it) => {
          const on = active === it.key, dim = active != null && !on;
          const showVal = it.value > 0 && (labels === "all" || (labels === "max" && it.value === max));
          return (
            <button key={it.key} type="button" className={`bx-col${on ? " on" : ""}${dim ? " dim" : ""}`} aria-pressed={on}
              aria-label={`${it.label}: ${fmt(it.value)}${it.tip?.length ? `, ${it.tip.join(", ")}` : ""}`}
              onClick={() => onPick?.(it.key)} onMouseEnter={() => setHover(it.key)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(it.key)} onBlur={() => setHover(null)}>
              {showVal && <span className="bx-val">{fmt(it.value)}</span>}
              <span className="bx-bar" style={{ height: it.value > 0 ? `max(2px, ${(it.value / top) * 100}%)` : 0 }} />
              <Tip item={it} show={hover === it.key} />
            </button>
          );
        })}
      </div>
      <div className="bx-ticks" aria-hidden>
        {items.map((it, i) => <span key={it.key}>{ticks === "all" || i % ticks === 0 ? it.tick ?? it.label : ""}</span>)}
      </div>
    </div>
  );
}

/** Ranked horizontal bars with a name and value columns (top products). Rows are buttons. */
export function BarList({ items, active, onPick, cols, widths, ariaLabel, head }: Pick & {
  items: (BarItem & { cells: ReactNode[] })[]; cols: string[]; ariaLabel: string; head?: string;
  /** CSS widths of the value columns, e.g. ["3rem", "3rem", "4.75rem"]. */
  widths?: string[];
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="bx-list" role="group" aria-label={ariaLabel} style={{ ["--bx-n" as string]: cols.length, ["--bx-tpl" as string]: `minmax(0, 1fr) ${(widths ?? cols.map(() => "4.5rem")).join(" ")}` }}>
      <div className="bx-lhead"><span>{head ?? ""}</span>{cols.map((c) => <span key={c}>{c}</span>)}</div>
      {items.map((it) => {
        const on = active === it.key, dim = active != null && !on;
        return (
          <button key={it.key} type="button" className={`bx-row${on ? " on" : ""}${dim ? " dim" : ""}`} aria-pressed={on} title={[it.label, ...(it.tip ?? [])].join("\n")} onClick={() => onPick?.(it.key)}>
            <span className="bx-name">
              <span className="truncate">{it.label}</span>
              <span className="bx-track"><span className="bx-fill" style={{ width: `${(it.value / max) * 100}%` }} /></span>
            </span>
            {it.cells.map((c, i) => <span key={i} className="bx-cell">{c}</span>)}
          </button>
        );
      })}
    </div>
  );
}

/** One bar split into parts of a whole, with a legend that names every part (parts past 7 fold into "Other"). */
const OTHER = "__other";

export function ShareBar({ items, active, onPick, ariaLabel, total, right }: Pick & {
  items: BarItem[]; ariaLabel: string; total: number; right?: (it: BarItem) => ReactNode;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const all = items.filter((i) => i.value > 0);
  // Eight colors at most, in fixed order: the rest fold into "Other" (not clickable).
  const shown = all.length > 8 ? [...all.slice(0, 7), { key: OTHER, label: `Other (${all.length - 7})`, value: all.slice(7).reduce((a, i) => a + i.value, 0) }] : all;
  return (
    <div className="bx-share" role="group" aria-label={ariaLabel}>
      <div className="bx-stack">
        {shown.map((it, i) => {
          const on = active === it.key, dim = active != null && !on;
          return (
            <button key={it.key} type="button" className={`bx-seg${on ? " on" : ""}${dim ? " dim" : ""}`} aria-label={it.label} aria-pressed={on}
              style={{ flexGrow: it.value, background: `var(--series-${i + 1})` }} disabled={it.key === OTHER} onClick={() => onPick?.(it.key)}
              onMouseEnter={() => setHover(it.key)} onMouseLeave={() => setHover(null)}>
              <Tip item={it} show={hover === it.key} />
            </button>
          );
        })}
      </div>
      <ul className="bx-legend">
        {shown.map((it, i) => {
          const on = active === it.key, dim = active != null && !on;
          return (
            <li key={it.key}>
              <button type="button" className={`bx-lrow${on ? " on" : ""}${dim ? " dim" : ""}`} aria-pressed={on} disabled={it.key === OTHER} onClick={() => onPick?.(it.key)}>
                <span className="bx-dot" style={{ background: `var(--series-${i + 1})` }} />
                <span className="min-w-0 flex-1 truncate text-left">{it.label}</span>
                {right ? right(it) : <span className="bx-cell">{total ? `${Math.round((it.value / total) * 100)}%` : "–"}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
