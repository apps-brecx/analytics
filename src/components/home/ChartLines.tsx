"use client";
import { useRef, useState } from "react";
import { Chevron, Popover } from "@/components/ui/Popover";
import { InfoTip } from "@/components/ui/InfoTip";
import type { CardDef } from "@/lib/metrics";
import { isTerm } from "@/lib/glossary";
import { CHART_MAIN, CHART_MORE, MAX_LINES } from "@/lib/home-layout";
import { SERIES_COLORS } from "./HomeChart";

/**
 * The "Lines" button on a Home chart: a checklist of what the chart can draw. Only lines in the chart's own unit are
 * offered (a dollar chart lists dollar lines), so every line on a chart can be read against the same scale. The main
 * lines come first; the rest sit under "More lines" so the list stays short. A ticked box takes its line's colour,
 * and the "i" after each name explains the line (wording from lib/glossary.ts).
 */
export function ChartLines({ selected, byKey, onChange, onReset, canReset, dayOnly }: {
  selected: string[]; byKey: Map<string, CardDef>; onChange: (keys: string[]) => void; onReset: () => void; canReset: boolean;
  /** On a one-day (by hour) chart: lines that only exist per day. They can still be ticked; the row says they show from 2 days. */
  dayOnly?: string[];
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const unit = byKey.get(selected[0])?.fmt ?? "money";
  const fits = (k: string) => byKey.get(k)?.fmt === unit;
  const main = CHART_MAIN.filter(fits);
  const groups = CHART_MORE.map((g) => ({ ...g, keys: g.keys.filter(fits) })).filter((g) => g.keys.length);
  const extra = groups.flatMap((g) => g.keys);
  const [more, setMore] = useState(false);
  // With few main lines in this unit (a count or % chart), show everything without the extra click.
  const showMore = more || main.length < 3 || selected.some((k) => extra.includes(k));
  const full = selected.length >= MAX_LINES;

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
      <div key={k} className={`cl-row ${locked ? "is-locked" : ""}`}>
        <button type="button" role="menuitemcheckbox" aria-checked={on} aria-disabled={locked || undefined} className="cl-toggle" onClick={() => toggle(k)}
          title={locked ? (on ? "A chart needs at least one line" : `Up to ${MAX_LINES} lines at once`) : undefined}>
          <span className="cl-box" style={on ? { background: SERIES_COLORS[i % SERIES_COLORS.length], borderColor: SERIES_COLORS[i % SERIES_COLORS.length] } : undefined} aria-hidden>
            {on && <svg width="10" height="10" viewBox="0 0 14 14"><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
          </span>
          <span className="min-w-0">
            <span className="ui-option-label">{d.label}</span>
            {dayOnly?.includes(k) && <span className="ui-option-hint">By day only: shows when 2+ days are picked</span>}
          </span>
        </button>
        {isTerm(k) ? <InfoTip term={k} /> : <InfoTip text={d.formula} label={d.label} />}
      </div>
    );
  };

  return (
    <>
      <button ref={btn} type="button" className={`btn btn-sm ui-trigger ${open ? "open" : ""}`} aria-haspopup="menu" aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>
        Lines <span className="cl-count">{selected.length}</span><Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Lines on this chart" role="menu" className="ui-list-pop cl-pop">
        <div className="ui-list" onClick={(e) => e.stopPropagation()}>
          {main.map(row)}
          {main.length >= 3 && extra.length > 0 && (
            <button type="button" className="cl-more" aria-expanded={showMore} onClick={() => setMore(!showMore)}>
              <Chevron open={showMore} /> {showMore ? "Fewer lines" : "More lines"}
            </button>
          )}
          {showMore && groups.map((g) => (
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
    </>
  );
}
