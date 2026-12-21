"use client";
import { useEffect, useRef, useState } from "react";
import { Chevron, Popover } from "@/components/ui/Popover";
import { RangeSlider } from "@/components/ui/RangeSlider";

export type RangeDef = { key: string; label: string; unit: "time" | "count" | "money"; min: number | null; max: number | null };

const PRESETS: Record<RangeDef["unit"], { label: string; min: number | null; max: number | null }[]> = {
  time: [{ label: "10 s or more", min: 10, max: null }, { label: "30 s or more", min: 30, max: null }, { label: "1 min or more", min: 60, max: null }, { label: "2 min or more", min: 120, max: null }, { label: "5 min or more", min: 300, max: null }, { label: "Under 10 s", min: null, max: 10 }],
  count: [{ label: "2 or more", min: 2, max: null }, { label: "5 or more", min: 5, max: null }, { label: "10 or more", min: 10, max: null }, { label: "Just 1", min: null, max: 1 }],
  money: [{ label: "$25 or more", min: 25, max: null }, { label: "$50 or more", min: 50, max: null }, { label: "$100 or more", min: 100, max: null }, { label: "Under $25", min: null, max: 25 }],
};

/** Slider stops. The first stop on the left handle means "no minimum"; the last stop (Infinity) on the right handle means "no maximum". */
export const STOPS: Record<RangeDef["unit"], number[]> = {
  time: [0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 420, 600, 900, 1200, 1800, Infinity],
  count: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 30, 50, Infinity],
  money: [0, 10, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 500, Infinity],
};
const TICKS: Record<RangeDef["unit"], number[]> = { time: [0, 60, 300, 900], count: [1, 5, 10, 20], money: [0, 50, 150, 300] };

/** Short tick label under the slider: "0", "1 min", "$50", "15". */
function tick(unit: RangeDef["unit"], v: number) {
  if (unit === "time") return v === 0 ? "0" : v < 60 ? `${v} s` : `${v / 60} min`;
  return unit === "money" ? `$${v}` : String(v);
}
/** Index of the stop nearest to v (null = the open end). */
export function nearestStop(stops: number[], v: number | null, end: "lo" | "hi") {
  if (v == null) return end === "lo" ? 0 : stops.length - 1;
  let best = 0;
  for (let i = 1; i < stops.length - 1; i++) if (Math.abs(stops[i] - v) < Math.abs(stops[best] - v)) best = i;
  return best;
}

/** "2 min", "45 s", "1 min 30 s" from seconds. */
function time(sec: number) {
  if (sec < 60) return `${+sec.toFixed(1)} s`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return s ? `${m} min ${s} s` : `${m} min`;
}
export function showValue(unit: RangeDef["unit"], v: number) {
  return unit === "time" ? time(v) : unit === "money" ? `$${v.toLocaleString()}` : `${v.toLocaleString()} page${v === 1 ? "" : "s"}`;
}
/** "2 min or more", "Up to 30 s", "30 s to 2 min". */
export function rangeText(d: Pick<RangeDef, "unit" | "min" | "max">) {
  if (d.min != null && d.max != null) return d.min === d.max ? `Exactly ${showValue(d.unit, d.min)}` : `${showValue(d.unit, d.min)} to ${showValue(d.unit, d.max)}`;
  if (d.min != null) return `${showValue(d.unit, d.min)} or more`;
  if (d.max != null) return `Up to ${showValue(d.unit, d.max)}`;
  return "Any";
}

/** A number filter set with a two-handle slider: the left handle is "at least", the right one "at most". Nothing to type. */
export function RangeFilter({ d, onApply }: { d: RangeDef; onApply: (min: number | null, max: number | null) => void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const stops = STOPS[d.unit];
  const last = stops.length - 1;
  const [lo, setLo] = useState(() => nearestStop(stops, d.min, "lo"));
  const [hi, setHi] = useState(() => nearestStop(stops, d.max, "hi"));
  useEffect(() => { if (open) { setLo(nearestStop(stops, d.min, "lo")); setHi(nearestStop(stops, d.max, "hi")); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const minV = lo === 0 ? null : stops[lo];
  const maxV = hi === last ? null : stops[hi];
  const apply = (min: number | null, max: number | null) => { setOpen(false); onApply(min, max); };
  const on = d.min != null || d.max != null;
  // The left handle can't sit on "No max" and the right one can't sit on "No min".
  const change = (l: number, h: number) => { setLo(Math.min(l, last - 1)); setHi(Math.max(h, 1)); };
  const valueText = (i: number, which: "lo" | "hi") =>
    which === "lo" && i === 0 ? "No minimum" : which === "hi" && i === last ? "No maximum" : showValue(d.unit, stops[i]);
  const picked = minV == null && maxV == null ? "Any" : rangeText({ unit: d.unit, min: minV, max: maxV });

  return (
    <>
      <button ref={btn} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={d.label}
        className={`input ui-trigger ${open ? "open" : ""} max-w-[20rem] ${on ? "!border-[var(--accent)] font-medium" : ""}`} onClick={() => setOpen(!open)}>
        <span className="muted ui-prefix">{d.label}</span>
        <span className={`truncate ${on ? "" : "muted"}`}>{rangeText(d)}</span>
        <Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label={d.label} className="w-[21rem] p-3">
        <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); apply(minV, maxV); }}>
          <div className="flex items-baseline justify-between gap-2">
            <span className="muted text-xs">{d.label}</span>
            <span className="text-[15px] font-semibold" aria-live="polite">{picked}</span>
          </div>
          <RangeSlider count={stops.length} lo={lo} hi={hi} onChange={change} label={d.label} valueText={valueText}
            ticks={[...TICKS[d.unit].map((v) => ({ at: stops.indexOf(v), text: tick(d.unit, v) })), { at: last, text: "No max" }]} />
          <div className="flex flex-wrap gap-1.5">
            {PRESETS[d.unit].map((p) => <button key={p.label} type="button" className="chip hover:border-[var(--accent)]" onClick={() => apply(p.min, p.max)}>{p.label}</button>)}
          </div>
          <div className="flex items-center justify-end gap-2">
            {on && <button type="button" className="btn" onClick={() => apply(null, null)}>Clear</button>}
            <button type="submit" className="btn btn-primary">Apply</button>
          </div>
        </form>
      </Popover>
    </>
  );
}
