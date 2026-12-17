"use client";
import { useEffect, useRef, useState } from "react";
import { Chevron, Popover } from "@/components/ui/Popover";

export type RangeDef = { key: string; label: string; unit: "time" | "count" | "money"; min: number | null; max: number | null };

const PRESETS: Record<RangeDef["unit"], { label: string; min: number | null; max: number | null }[]> = {
  time: [{ label: "10 s or more", min: 10, max: null }, { label: "30 s or more", min: 30, max: null }, { label: "1 min or more", min: 60, max: null }, { label: "2 min or more", min: 120, max: null }, { label: "5 min or more", min: 300, max: null }, { label: "Under 10 s", min: null, max: 10 }],
  count: [{ label: "2 or more", min: 2, max: null }, { label: "5 or more", min: 5, max: null }, { label: "10 or more", min: 10, max: null }, { label: "Just 1", min: null, max: 1 }],
  money: [{ label: "$25 or more", min: 25, max: null }, { label: "$50 or more", min: 50, max: null }, { label: "$100 or more", min: 100, max: null }, { label: "Under $25", min: null, max: 25 }],
};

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
  if (d.min != null && d.max != null) return `${showValue(d.unit, d.min)} to ${showValue(d.unit, d.max)}`;
  if (d.min != null) return `${showValue(d.unit, d.min)} or more`;
  if (d.max != null) return `Up to ${showValue(d.unit, d.max)}`;
  return "Any";
}

/** A number filter: at least and/or at most, either left empty. Time is typed in minutes or seconds. */
export function RangeFilter({ d, onApply }: { d: RangeDef; onApply: (min: number | null, max: number | null) => void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const isTime = d.unit === "time";
  const startMult = isTime && ((d.min != null && d.min < 60 && d.min % 60 !== 0) || (d.max != null && d.max < 60 && d.max % 60 !== 0)) ? 1 : 60;
  const [mult, setMult] = useState(isTime ? startMult : 1); // time only: 60 = minutes, 1 = seconds
  const toField = (v: number | null, m = mult) => (v == null ? "" : String(+(v / m).toFixed(2)));
  const [lo, setLo] = useState(toField(d.min));
  const [hi, setHi] = useState(toField(d.max));
  useEffect(() => { if (open) { setLo(toField(d.min)); setHi(toField(d.max)); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const parse = (t: string, m = mult) => { const x = Number(t.replace(/[$,\s]/g, "")); return t.trim() === "" || !Number.isFinite(x) || x < 0 ? null : x * m; };
  const lowV = parse(lo), highV = parse(hi);
  const bad = lowV != null && highV != null && highV < lowV;
  const apply = (min: number | null, max: number | null) => { setOpen(false); onApply(min, max); };
  const unitWord = isTime ? (mult === 60 ? "minutes" : "seconds") : d.unit === "money" ? "dollars" : "pages";
  const on = d.min != null || d.max != null;
  const switchUnit = (m: number) => {
    const conv = (t: string) => { const v = parse(t); return v == null ? t : String(+(v / m).toFixed(2)); };
    setLo(conv(lo)); setHi(conv(hi)); setMult(m);
  };

  return (
    <>
      <button ref={btn} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={d.label}
        className={`input ui-trigger ${open ? "open" : ""} max-w-[20rem] ${on ? "!border-[var(--accent)] font-medium" : ""}`} onClick={() => setOpen(!open)}>
        <span className="muted ui-prefix">{d.label}</span>
        <span className={`truncate ${on ? "" : "muted"}`}>{rangeText(d)}</span>
        <Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label={d.label} className="w-[20rem] p-3">
        <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); if (!bad) apply(lowV, highV); }}>
          <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1"><span className="muted block text-xs">At least</span>
              <input autoFocus inputMode="decimal" className="input w-full" placeholder="No minimum" value={lo} onChange={(e) => setLo(e.target.value)} aria-label={`${d.label}: at least, in ${unitWord}`} /></label>
            <label className="min-w-0 flex-1"><span className="muted block text-xs">At most</span>
              <input inputMode="decimal" className="input w-full" placeholder="No maximum" value={hi} onChange={(e) => setHi(e.target.value)} aria-label={`${d.label}: at most, in ${unitWord}`} /></label>
          </div>
          {isTime ? (
            <div className="flex items-center gap-1.5 text-xs" role="radiogroup" aria-label="Unit">
              <span className="muted">In</span>
              {([[60, "minutes"], [1, "seconds"]] as const).map(([m, w]) => (
                <button key={w} type="button" role="radio" aria-checked={mult === m} className={`chip ${mult === m ? "!border-[var(--accent)] font-semibold" : ""}`} onClick={() => switchUnit(m)}>{w}</button>
              ))}
              <span className="muted">· leave a box empty for no limit</span>
            </div>
          ) : <div className="muted text-xs">In {unitWord}. Leave a box empty for no limit.</div>}
          {bad && <div className="text-xs text-[var(--st-critical)]">“At most” is less than “At least”.</div>}
          <div className="flex flex-wrap gap-1.5">
            {PRESETS[d.unit].map((p) => <button key={p.label} type="button" className="chip hover:border-[var(--accent)]" onClick={() => apply(p.min, p.max)}>{p.label}</button>)}
          </div>
          <div className="flex items-center justify-end gap-2">
            {on && <button type="button" className="btn" onClick={() => apply(null, null)}>Clear</button>}
            <button type="submit" className="btn btn-primary" disabled={bad}>Apply</button>
          </div>
        </form>
      </Popover>
    </>
  );
}
