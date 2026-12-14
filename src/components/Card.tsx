import { delta, fmt } from "@/lib/format";
import type { CardDef } from "@/lib/metrics";
import { isTerm } from "@/lib/glossary";
import { InfoTip } from "@/components/ui/InfoTip";

/** Change vs the comparison period, coloured by whether the move is good. Rates show the change in points. */
export function Change({ def, value, prev }: { def: CardDef; value: number; prev?: number | null }) {
  if (prev == null) return null;
  const pts = def.fmt === "pct";
  const d = pts ? (Number.isFinite(value - prev) ? value - prev : null) : delta(value, prev);
  if (d == null) return <span className="muted whitespace-nowrap">n/a</span>;
  const flat = Math.abs(d) < (pts ? 0.00005 : 0.0005);
  const good = flat || def.good === "neutral" ? null : (d > 0) === (def.good === "up");
  const tone = good == null ? "text-[var(--text-secondary)]" : good ? "text-[var(--good-text)]" : "text-[var(--bad-text)]";
  const sign = flat ? "" : d > 0 ? "+" : "−";
  const txt = pts ? `${sign}${Math.abs(d * 100).toFixed(Math.abs(d) < 0.001 ? 2 : 1)} pt` : `${sign}${Math.abs(d * 100).toFixed(1)}%`;
  return <span className={`font-semibold tabular-nums ${tone}`}>{txt}</span>;
}

/** A headline number: value, change vs comparison, sparkline, progress to target. The info icon explains how it is worked out. */
export function Card({ def, value, prev, series, target }: { def: CardDef; value: number; prev?: number | null; series?: number[]; target?: number | null }) {
  return (
    <div className="card has-corner group flex flex-col gap-0.5 px-3.5 py-2.5">
      <div className="label-row text-xs text-[var(--text-secondary)]"><span className="lbl">{def.label}</span>{isTerm(def.key) ? <InfoTip corner term={def.key} /> : <InfoTip corner label={def.label} text={def.formula} />}</div>
      <div className="flex items-end justify-between gap-2">
        <span className="text-[22px] font-semibold leading-tight tracking-[-0.01em] tabular-nums">{fmt(value, def.fmt)}</span>
        {series && series.length > 1 && <Spark values={series} />}
      </div>
      <div className="text-xs tabular-nums">
        <Change def={def} value={value} prev={prev} />
        {prev != null && <span className="muted ml-1">vs {fmt(prev, def.fmt)}</span>}
      </div>
      {target != null && target > 0 && (
        <div className="mt-1 h-1 w-full bg-[var(--grid)]" title={`Target ${fmt(target, def.fmt)}`}><div className="h-1 bg-[var(--series-1)]" style={{ width: `${Math.min(100, (value / target) * 100)}%` }} /></div>
      )}
    </div>
  );
}

export function Spark({ values, w = 72, h = 24 }: { values: number[]; w?: number; h?: number }) {
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - ((v - min) / span) * (h - 4)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="shrink-0">
      <polyline points={pts} fill="none" stroke="var(--series-1)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
