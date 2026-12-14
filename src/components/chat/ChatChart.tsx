"use client";
// A small chart inside an answer: lines use the dashboard's own trend chart,
// bars are plain labeled rows so every name shows in full in the narrow panel.
import { TrendChart } from "../TrendChart";
import type { ChartSpec } from "./chart";

const fmtValue = (v: number, f: ChartSpec["format"]) =>
  f === "money" ? `$${Math.round(v).toLocaleString("en-US")}` : f === "pct" ? `${(v * 100).toFixed(1)}%` : Math.round(v).toLocaleString("en-US");

export default function ChatChart({ spec }: { spec: ChartSpec }) {
  return (
    <figure className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2">
      {spec.title && <figcaption className="mb-1 px-1 text-xs font-medium text-[var(--text-secondary)]">{spec.title}</figcaption>}
      {spec.type === "line" ? (
        <TrendChart
          height={170}
          fmt={spec.format}
          series={spec.series.map((label, i) => ({ key: `s${i}`, label, color: `var(--series-${i + 1})` }))}
          data={spec.points.map((p) => Object.fromEntries([["day", p.x], ...p.y.map((v, i) => [`s${i}`, v])]))}
        />
      ) : (
        <Bars spec={spec} />
      )}
    </figure>
  );
}

function Bars({ spec }: { spec: ChartSpec }) {
  const max = Math.max(...spec.points.map((p) => Math.abs(p.y[0])), 0) || 1;
  return (
    <ul className="space-y-1.5 px-1 py-1" aria-label={spec.title || spec.series[0]}>
      {spec.points.map((p) => (
        <li key={p.x} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-xs">
          <span className="truncate" title={p.x}>{p.x}</span>
          <span className="h-2.5 rounded-sm bg-[var(--grid)]">
            <span className="block h-full rounded-sm bg-[var(--series-1)]" style={{ width: `${(Math.abs(p.y[0]) / max) * 100}%` }} />
          </span>
          <span className="tabular-nums text-[var(--text-secondary)]">{fmtValue(p.y[0], spec.format)}</span>
        </li>
      ))}
    </ul>
  );
}
