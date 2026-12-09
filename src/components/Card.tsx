import { delta, fmt } from "@/lib/format";
import type { CardDef } from "@/lib/metrics";

/** A number card: value, change vs comparison (colored by whether it is good), sparkline, formula tooltip. */
export function Card({ def, value, prev, series, target }: { def: CardDef; value: number; prev?: number | null; series?: number[]; target?: number | null }) {
  const d = delta(value, prev);
  const good = d == null || def.good === "neutral" ? null : (d > 0) === (def.good === "up");
  return (
    <div className="card group relative flex flex-col gap-1 p-4" title={def.formula}>
      <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
        <span>{def.label}</span>
        <span className="cursor-help opacity-60" aria-label={def.formula}>ⓘ</span>
      </div>
      <div className="text-2xl font-semibold tabular-nums">{fmt(value, def.fmt)}</div>
      <div className="flex items-end justify-between gap-2">
        <span className={`text-xs tabular-nums ${good == null ? "text-[var(--text-secondary)]" : good ? "text-[var(--good-text)]" : "text-[var(--bad-text)]"}`}>
          {d == null ? (prev == null ? "" : "no change data") : `${d > 0 ? "▲" : d < 0 ? "▼" : ""} ${Math.abs(d * 100).toFixed(1)}%`}
          {prev != null && <span className="ml-1 text-[var(--text-secondary)]">vs {fmt(prev, def.fmt)}</span>}
        </span>
        {series && series.length > 1 && <Spark values={series} />}
      </div>
      {target != null && target > 0 && (
        <div className="mt-1 h-1 w-full rounded bg-[var(--grid)]"><div className="h-1 rounded bg-[var(--series-1)]" style={{ width: `${Math.min(100, (value / target) * 100)}%` }} /></div>
      )}
      <div className="pointer-events-none absolute left-2 right-2 top-full z-20 mt-1 hidden rounded-md bg-[var(--tooltip-bg)] p-2 text-xs text-[var(--tooltip-text)] shadow-lg group-hover:block">{def.formula}</div>
    </div>
  );
}

export function Spark({ values }: { values: number[] }) {
  const w = 72, h = 22;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - ((v - min) / span) * (h - 4)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="shrink-0">
      <polyline points={pts} fill="none" stroke="var(--series-1)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
