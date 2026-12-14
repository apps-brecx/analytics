"use client";
import { useEffect, useRef, useState } from "react";
import { addDayKey, addMonths, addMonthsToDay, daysInMonth, fmtDayLong, monthLabel, monthOf, monthShort, weekday, type Range } from "@/lib/days";

const WEEK = [["Su", "Sunday"], ["Mo", "Monday"], ["Tu", "Tuesday"], ["We", "Wednesday"], ["Th", "Thursday"], ["Fr", "Friday"], ["Sa", "Saturday"]];
const Arrow = ({ dir }: { dir: "left" | "right" }) => <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d={dir === "left" ? "M8.5 3L4.5 7l4 4" : "M5.5 3l4 4-4 4"} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/**
 * Our own month calendar. Pick one day, or a range with two clicks (the range previews as you hover or arrow around).
 * Keyboard: arrows move a day or a week, Home/End jump to the week's ends, PageUp/PageDown change month (with Shift, year),
 * Enter picks. Click the month name to jump to another month or year.
 */
export function Calendar({ from, to, onPick, today, max, min, months = 1, tone = "accent", ghost, autoFocus = false, label }: {
  /** Selected day, or the start of the selected range. */
  from: string | null;
  /** End of the range. Null while the second day is still to be picked. For one-day pickers pass the same day as `from`. */
  to: string | null;
  onPick: (day: string) => void; today: string; max?: string; min?: string;
  /** How many months to show side by side. */
  months?: 1 | 2;
  /** "compare" colours the selection differently so the comparison range is not mistaken for the main one. */
  tone?: "accent" | "compare";
  /** Another range to outline for reference (the main date range, inside the comparison calendar). */
  ghost?: Range | null;
  autoFocus?: boolean; label: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const lastMonth = max ? monthOf(max) : null;
  const clampView = (m: string) => (lastMonth && addMonths(m, months - 1) > lastMonth ? addMonths(lastMonth, -(months - 1)) : m);
  const [view, setView] = useState(() => clampView(addMonths(monthOf(to ?? from ?? today), -(months - 1))));
  const [cursor, setCursor] = useState(() => to ?? from ?? today);
  const [hover, setHover] = useState<string | null>(null);
  const [jump, setJump] = useState<number | null>(null); // year shown in the month chooser, when open
  const wantFocus = useRef(autoFocus);
  const picking = from != null && to == null;

  const visible = (day: string, v = view) => monthOf(day) >= v && monthOf(day) <= addMonths(v, months - 1);
  const allowed = (day: string) => (!max || day <= max) && (!min || day >= min);

  // Follow the selection when it changes from outside (typed dates, presets).
  useEffect(() => {
    const d = to ?? from;
    if (!d) return;
    setCursor(d);
    setView((v) => (visible(d, v) ? v : clampView(addMonths(monthOf(d), monthOf(d) > v ? -(months - 1) : 0))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);
  // Changing between one and two months (phone rotated, window resized) must not leave the view past the last month.
  useEffect(() => {
    const v = clampView(view);
    if (v !== view) setView(v);
    if (!visible(cursor, v)) setCursor(`${v}-01`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months]);

  useEffect(() => {
    if (!wantFocus.current || jump != null) return;
    const el = root.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`);
    if (el) { el.focus(); wantFocus.current = false; }
  });

  const go = (day: string) => {
    const d = max && day > max ? max : min && day < min ? min : day;
    wantFocus.current = true;
    setCursor(d);
    setHover(null);
    if (!visible(d)) setView(clampView(monthOf(d) < view ? monthOf(d) : addMonths(monthOf(d), -(months - 1))));
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (jump != null) return;
    const k = e.key;
    const next = k === "ArrowLeft" ? addDayKey(cursor, -1) : k === "ArrowRight" ? addDayKey(cursor, 1) : k === "ArrowUp" ? addDayKey(cursor, -7) : k === "ArrowDown" ? addDayKey(cursor, 7)
      : k === "Home" ? addDayKey(cursor, -weekday(cursor)) : k === "End" ? addDayKey(cursor, 6 - weekday(cursor))
      : k === "PageUp" ? addMonthsToDay(cursor, e.shiftKey ? -12 : -1) : k === "PageDown" ? addMonthsToDay(cursor, e.shiftKey ? 12 : 1) : null;
    if (next) { e.preventDefault(); go(next); }
  };
  const page = (n: number) => {
    const v = clampView(addMonths(view, n));
    setView(v);
    if (!visible(cursor, v)) setCursor(`${n < 0 ? addMonths(v, months - 1) : v}-01`);
  };

  // What to paint: the chosen range, or the range being built toward the hovered / focused day.
  const end = picking ? hover ?? cursor : to;
  const lo = from && end ? (from <= end ? from : end) : from;
  const hi = from && end ? (from <= end ? end : from) : from;
  const atEnd = lastMonth != null && addMonths(view, months - 1) >= lastMonth;

  if (jump != null) {
    return (
      <div ref={root} className={`ui-cal tone-${tone}`} data-months={months}>
        <div className="ui-cal-head">
          <button type="button" className="ui-icon-btn" aria-label="Previous year" onClick={() => setJump(jump - 1)}><Arrow dir="left" /></button>
          <span className="ui-cal-title" aria-live="polite">{jump}</span>
          <button type="button" className="ui-icon-btn" aria-label="Next year" disabled={lastMonth != null && String(jump + 1) > lastMonth.slice(0, 4)} onClick={() => setJump(jump + 1)}><Arrow dir="right" /></button>
        </div>
        <div className="ui-cal-months" role="group" aria-label={`Months of ${jump}`}>
          {Array.from({ length: 12 }, (_, i) => {
            const m = `${jump}-${String(i + 1).padStart(2, "0")}`;
            const here = m >= view && m <= addMonths(view, months - 1);
            return (
              <button key={m} type="button" autoFocus={m === monthOf(cursor) || (i === 0 && String(jump) !== cursor.slice(0, 4))} disabled={lastMonth != null && m > lastMonth} aria-pressed={here}
                className={`ui-cal-month ${here ? "on" : ""} ${m === monthOf(today) ? "today" : ""}`}
                onClick={() => { const v = clampView(m); setView(v); setCursor(visible(cursor, v) ? cursor : `${m}-01`); wantFocus.current = true; setJump(null); }}>
                {monthShort(i)}
              </button>
            );
          })}
        </div>
        <button type="button" className="ui-link mt-2 text-xs" onClick={() => { wantFocus.current = true; setJump(null); }}>Back to days</button>
      </div>
    );
  }

  return (
    <div ref={root} className={`ui-cal tone-${tone} ${picking ? "picking" : ""}`} data-months={months} onKeyDown={onKey} onMouseLeave={() => setHover(null)} role="group" aria-label={label}>
      <div className="ui-cal-grids">
        {Array.from({ length: months }, (_, mi) => {
          const m = addMonths(view, mi), first = `${m}-01`, lead = weekday(first), n = daysInMonth(m);
          const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: n }, (_, d) => addDayKey(first, d))];
          while (cells.length % 7) cells.push(null);
          return (
            <div key={m} className="ui-cal-month-pane">
              <div className="ui-cal-head">
                {mi === 0 ? <button type="button" className="ui-icon-btn" aria-label="Previous month" onClick={() => page(-1)}><Arrow dir="left" /></button> : <span className="ui-icon-gap" />}
                <button type="button" className="ui-cal-title" aria-label={`${monthLabel(m)}. Choose another month or year`} onClick={() => setJump(Number(m.slice(0, 4)))}>{monthLabel(m)}</button>
                {mi === months - 1 ? <button type="button" className="ui-icon-btn" aria-label="Next month" disabled={atEnd} onClick={() => page(1)}><Arrow dir="right" /></button> : <span className="ui-icon-gap" />}
              </div>
              <table role="grid" aria-label={monthLabel(m)} className="ui-cal-grid">
                <thead><tr>{WEEK.map(([s, l]) => <th key={s} scope="col" abbr={l}>{s}</th>)}</tr></thead>
                <tbody>
                  {Array.from({ length: cells.length / 7 }, (_, w) => (
                    <tr key={w}>
                      {cells.slice(w * 7, w * 7 + 7).map((d, i) => {
                        if (!d) return <td key={i} role="gridcell" aria-hidden />;
                        const inRange = lo != null && hi != null && d >= lo && d <= hi;
                        const isStart = d === lo, isEnd = d === hi, ok = allowed(d);
                        const inGhost = ghost != null && d >= ghost.from && d <= ghost.to;
                        const cls = ["ui-day", inRange && "in", isStart && "start", isEnd && "end", d === today && "today", inGhost && "ghost"].filter(Boolean).join(" ");
                        return (
                          <td key={i} role="gridcell" aria-selected={inRange} className={cls}>
                            <button type="button" data-day={d} disabled={!ok} tabIndex={d === cursor ? 0 : -1} aria-label={`${fmtDayLong(d)}${d === today ? ", today" : ""}`} aria-current={d === today ? "date" : undefined}
                              onClick={() => { setCursor(d); onPick(d); }} onMouseEnter={() => picking && ok && setHover(d)} onFocus={() => { if (d !== cursor) setCursor(d); }}>
                              {Number(d.slice(8))}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>
    </div>
  );
}
