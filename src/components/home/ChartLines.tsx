"use client";
import { useId, useRef, useState } from "react";
import { Chevron, Popover } from "@/components/ui/Popover";
import { TipCard } from "@/components/ui/Tip";
import type { CardDef } from "@/lib/metrics";
import { GLOSSARY, isTerm } from "@/lib/glossary";
import { CHART_MAIN, CHART_MORE, MAX_LINES } from "@/lib/home-layout";
import { SERIES_COLORS } from "./HomeChart";

type Box = { top: number; left: number; right: number; bottom: number };

/**
 * The "Lines" button on a Home chart: a checklist of what the chart can draw. The main lines are listed first; the
 * rest sit under "More lines" so the list stays short. A ticked line's box takes the colour of its line on the chart.
 */
export function ChartLines({ selected, byKey, onChange, onReset, canReset }: {
  selected: string[]; byKey: Map<string, CardDef>; onChange: (keys: string[]) => void; onReset: () => void; canReset: boolean;
}) {
  const uid = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const extra = CHART_MORE.flatMap((g) => g.keys);
  const [more, setMore] = useState(false);
  const [tip, setTip] = useState<{ key: string; at: Box } | null>(null);
  const showMore = more || selected.some((k) => extra.includes(k));
  const full = selected.length >= MAX_LINES;

  // The explanation shows when pointing with a mouse or moving with the keyboard, not on a tap (it would cover the list).
  const explain = (k: string, el: HTMLElement) => { const r = el.getBoundingClientRect(); setTip({ key: k, at: { top: r.top, left: r.left, right: r.right, bottom: r.bottom } }); };
  const toggle = (k: string) => {
    if (selected.includes(k)) { if (selected.length > 1) onChange(selected.filter((x) => x !== k)); }
    else if (!full) onChange([...selected, k]);
  };
  const row = (k: string) => {
    const d = byKey.get(k);
    if (!d) return null;
    const i = selected.indexOf(k), on = i >= 0;
    const locked = (on && selected.length === 1) || (!on && full);
    return (
      <button key={k} type="button" role="menuitemcheckbox" aria-checked={on} aria-disabled={locked || undefined}
        className={`ui-option cl-row ${locked ? "is-locked" : ""}`} onClick={() => toggle(k)}
        aria-describedby={tip?.key === k ? `${uid}-tip` : undefined}
        title={locked ? (on ? "A chart needs at least one line" : `Up to ${MAX_LINES} lines at once`) : undefined}
        onPointerEnter={(e) => { if (e.pointerType === "mouse") explain(k, e.currentTarget); }}
        onPointerLeave={() => setTip(null)}
        onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) explain(k, e.currentTarget); }}
        onBlur={() => setTip(null)}>
        <span className="cl-box" style={on ? { background: SERIES_COLORS[i % SERIES_COLORS.length], borderColor: SERIES_COLORS[i % SERIES_COLORS.length] } : undefined} aria-hidden>
          {on && <svg width="10" height="10" viewBox="0 0 14 14"><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
        </span>
        <span className="ui-option-label">{d.label}</span>
      </button>
    );
  };
  const tipDef = tip ? byKey.get(tip.key) : undefined;

  return (
    <>
      <button ref={btn} type="button" className={`btn btn-sm ui-trigger ${open ? "open" : ""}`} aria-haspopup="menu" aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>
        Lines <span className="cl-count">{selected.length}</span><Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => { setOpen(false); setTip(null); }} anchor={btn} label="Lines on this chart" role="menu" className="ui-list-pop cl-pop">
        <div className="ui-list" onClick={(e) => e.stopPropagation()}>
          {CHART_MAIN.map(row)}
          <button type="button" className="cl-more" aria-expanded={showMore} onClick={() => setMore(!showMore)}>
            <Chevron open={showMore} /> {showMore ? "Fewer lines" : "More lines"}
          </button>
          {showMore && CHART_MORE.map((g) => (
            <div key={g.group} role="group" aria-label={g.group}>
              <div className="cl-group">{g.group}</div>
              {g.keys.map(row)}
            </div>
          ))}
        </div>
        <div className="cl-foot">
          <span>{full ? `${MAX_LINES} lines is the most one chart shows` : "Saved for you"}</span>
          {canReset && <button type="button" className="ui-link" onClick={() => { onReset(); setOpen(false); }}>Reset</button>}
        </div>
      </Popover>
      {tip && tipDef && <TipCard id={`${uid}-tip`} at={tip.at} side="right"><b>{tipDef.label}</b>{isTerm(tipDef.key) ? GLOSSARY[tipDef.key].what : tipDef.formula}</TipCard>}
    </>
  );
}
