import { delta, fmt } from "@/lib/format";
import type { CardDef, Fmt } from "@/lib/metrics";
import { isTerm } from "@/lib/glossary";
import { InfoTip } from "@/components/ui/InfoTip";

export type Good = "up" | "down" | "neutral";

/** Change vs the comparison period, coloured by whether the move is good. Rates show the change in points. */
export function Delta({ value, prev, pts = false, good = "up" }: { value: number; prev?: number | null; pts?: boolean; good?: Good }) {
  if (prev == null) return null;
  const d = pts ? (Number.isFinite(value - prev) ? value - prev : null) : delta(value, prev);
  if (d == null) return <span className="muted whitespace-nowrap">n/a</span>;
  const flat = Math.abs(d) < (pts ? 0.00005 : 0.0005);
  const up = flat || good === "neutral" ? null : (d > 0) === (good === "up");
  const tone = up == null ? "text-[var(--text-secondary)]" : up ? "text-[var(--good-text)]" : "text-[var(--bad-text)]";
  const sign = flat ? "" : d > 0 ? "+" : "−";
  const txt = pts ? `${sign}${Math.abs(d * 100).toFixed(Math.abs(d) < 0.001 ? 2 : 1)} pt` : `${sign}${Math.abs(d * 100).toFixed(1)}%`;
  return <span className={`font-semibold tabular-nums ${tone}`}>{txt}</span>;
}

export function Change({ def, value, prev }: { def: CardDef; value: number; prev?: number | null }) {
  return <Delta value={value} prev={prev} pts={def.fmt === "pct"} good={def.good} />;
}

/** A headline number's comparison: this figure for the comparison dates, already worked out the same way. */
export type Vs = { value: number; prev: number; was: string; pts: boolean; good: Good };

/** Builds the comparison for a headline number; nothing when there is no comparison period (or no value). */
export function vs(value: number | null | undefined, prev: number | null | undefined, f: Fmt | ((n: number) => string), o: { good?: Good; pts?: boolean } = {}): Vs | undefined {
  if (value == null || prev == null || !Number.isFinite(value) || !Number.isFinite(prev)) return undefined;
  return { value, prev, was: typeof f === "function" ? f(prev) : fmt(prev, f), pts: o.pts ?? f === "pct", good: o.good ?? "up" };
}

/** "+4.2% vs $1,234" under a headline number, the same line Home's cards show. */
export function VsLine({ c, className = "" }: { c?: Vs; className?: string }) {
  if (!c) return null;
  return <div className={`text-xs tabular-nums ${className}`}><Delta value={c.value} prev={c.prev} pts={c.pts} good={c.good} /><span className="muted ml-1">vs {c.was}</span></div>;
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
