"use client";
import { useEffect, useRef, useState } from "react";
import { PRESETS, PRESET_LABELS, addDayKey, daysBetween, fmtDay, fmtRange, parseDayInput, previousPeriod, previousYear, type Preset, type Range } from "@/lib/days";
import { Calendar } from "./Calendar";
import { Chevron, Popover, useNarrow } from "./Popover";
import { Check } from "./Select";

type Draft = { from: string; to: string | null };
type Go = (over: Record<string, string | null>) => void;
const days = (n: number) => `${n.toLocaleString()} day${n === 1 ? "" : "s"}`;

export const CalendarIcon = () => (
  <svg className="flex-none" width="14" height="14" viewBox="0 0 14 14" aria-hidden style={{ color: "var(--text-secondary)" }}>
    <rect x="1.5" y="2.5" width="11" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M1.5 5.8h11M4.5 1v3M9.5 1v3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

/** A text box that takes a typed date ("12/3/2026", "Dec 3", "2026-12-03"). Commits on Enter or when you leave it. */
function DayInput({ label, value, today, max, onCommit, autoFocus }: { label: string; value: string | null; today: string; max?: string; onCommit: (day: string) => void; autoFocus?: boolean }) {
  const shown = value ? fmtDay(value) : "";
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const parsed = parseDayInput(text, today);
  const ok = parsed != null && (!max || parsed <= max);
  const commit = () => { if (ok && parsed !== value) onCommit(parsed); else setText(shown); };
  return (
    <label>
      {label}
      <input className="input" value={text} autoFocus={autoFocus} placeholder="MM/DD/YYYY" autoComplete="off" spellCheck={false} aria-invalid={text !== "" && !ok}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }} />
    </label>
  );
}

/** Start and end boxes plus the calendar; shared by the date range picker and the comparison picker. */
function RangeEditor({ draft, setDraft, today, tone, ghost, months }: { draft: Draft; setDraft: (d: Draft) => void; today: string; tone: "accent" | "compare"; ghost?: Range | null; months: 1 | 2 }) {
  const pick = (d: string) => {
    if (draft.to == null) setDraft(d < draft.from ? { from: d, to: draft.from } : { from: draft.from, to: d });
    else setDraft({ from: d, to: null });
  };
  return (
    <>
      <div className="ui-range-inputs">
        <DayInput label="Start" value={draft.from} today={today} max={today} onCommit={(d) => setDraft({ from: d, to: draft.to != null && d > draft.to ? d : draft.to })} />
        <span className="dash" aria-hidden>–</span>
        <DayInput label="End" value={draft.to} today={today} max={today} onCommit={(d) => setDraft(d < draft.from ? { from: d, to: d } : { from: draft.from, to: d })} />
      </div>
      <Calendar from={draft.from} to={draft.to} onPick={pick} today={today} max={today} months={months} tone={tone} ghost={ghost} label={draft.to == null ? "Pick the end date" : "Pick the start date, then the end date"} />
    </>
  );
}

/** Up/Down (Left/Right on the phone's chip row) move through the quick choices; Tab moves on to the dates. */
function sideKeys(e: React.KeyboardEvent<HTMLDivElement>) {
  const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("button"));
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  items[(i + step + items.length) % items.length].focus();
}
const focusCalendar = (panel: HTMLElement | null) => panel?.querySelector<HTMLElement>('.ui-cal [tabindex="0"]')?.focus();

/** The main date range: quick ranges on the left, a two-month calendar on the right. */
export function DateRangePicker({ preset, range, today, go }: { preset: Preset; range: Range; today: string; go: Go }) {
  const btn = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(range);
  const [custom, setCustom] = useState(false); // "Custom range" was chosen in the list, even if no date changed yet
  const touched = custom || draft.from !== range.from || draft.to !== range.to;
  const current: Preset = touched ? "custom" : preset;
  const toggle = () => { if (!open) { setDraft(range); setCustom(false); } setOpen(!open); };
  const close = () => { setOpen(false); btn.current?.focus(); };
  const side = (p: Preset) => {
    if (p === "custom") { setCustom(true); focusCalendar(body.current); return; }
    close();
    go({ range: p, from: null, to: null });
  };
  const apply = () => {
    if (draft.to == null) return;
    close();
    if (touched || preset === "custom") go({ range: "custom", from: draft.from, to: draft.to });
  };
  return (
    <>
      <button ref={btn} type="button" className={`input ui-trigger ${open ? "open" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`Date range: ${PRESET_LABELS[preset]}, ${fmtRange(range)}`} title={fmtRange(range)} onClick={toggle}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); toggle(); } }}>
        <CalendarIcon />
        {preset !== "custom" && <><span className="ui-long font-medium">{PRESET_LABELS[preset]}</span><span className="ui-short font-medium">{PRESET_SHORT[preset]}</span></>}
        <span className={preset === "custom" ? "font-medium" : "muted ui-dates"}>{fmtRange(range)}</span>
        <Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Date range" className="ui-range-pop">
        <div className="ui-range" ref={body}>
          <div className="ui-range-side" role="group" aria-label="Quick ranges" onKeyDown={sideKeys}>
            {PRESETS.map((p) => (
              <button key={p} type="button" autoFocus={p === current} tabIndex={p === current ? 0 : -1} aria-pressed={p === current} className={`ui-option ${p === current ? "selected" : ""}`} onClick={() => side(p)}>
                <span className="flex-1">{PRESET_LABELS[p]}</span><Check on={p === current} />
              </button>
            ))}
          </div>
          <div className="ui-range-main">
            <RangeEditor draft={draft} setDraft={setDraft} today={today} tone="accent" months={narrow ? 1 : 2} />
            <div className="ui-range-foot">
              <span className="ui-range-note" aria-live="polite">{draft.to == null ? "Now pick the end date" : days(daysBetween(draft.from, draft.to))}</span>
              <button type="button" className="btn" onClick={close}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={draft.to == null} onClick={apply}>Apply</button>
            </div>
          </div>
        </div>
      </Popover>
    </>
  );
}

type Compare = "previous_period" | "previous_year" | "custom" | "none";
const COMPARE_LABELS: Record<Compare, string> = { previous_period: "Previous period", previous_year: "Same period last year", custom: "Custom range", none: "No comparison" };
/** Shorter trigger labels for when the header is short of room (the full name stays in the menu and the button's label). */
const COMPARE_SHORT: Record<Compare, string> = { previous_period: "Previous", previous_year: "Last year", custom: "Custom", none: "None" };
const PRESET_SHORT: Record<Preset, string> = { today: "Today", yesterday: "Yesterday", "7d": "7 days", "14d": "14 days", "30d": "30 days", "90d": "90 days", mtd: "MTD", qtd: "QTD", ytd: "YTD", custom: "Custom" };

/** What the numbers are compared with: the period before, the same dates last year, or any dates picked on the calendar. */
export function ComparePicker({ compare, compareRange, range, today, go }: { compare: Compare; compareRange: Range | null; range: Range; today: string; go: Go }) {
  const btn = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const start: Range = compareRange ?? previousPeriod(range);
  const [draft, setDraft] = useState<Draft>(start);
  const [custom, setCustom] = useState(false); // "Custom range" was chosen in the list, even if no date changed yet
  const touched = custom || draft.from !== start.from || draft.to !== start.to;
  const current: Compare = touched ? "custom" : compare;
  const n = daysBetween(range.from, range.to);
  const hints: Record<Compare, string> = { previous_period: fmtRange(previousPeriod(range)), previous_year: fmtRange(previousYear(range)), custom: compare === "custom" && compareRange ? fmtRange(compareRange) : "Pick any dates on the calendar", none: "Hide the change vs. before" };
  const toggle = () => { if (!open) { setDraft(start); setCustom(false); } setOpen(!open); };
  const close = () => { setOpen(false); btn.current?.focus(); };
  const side = (c: Compare) => {
    if (c === "custom") { setCustom(true); focusCalendar(body.current); return; }
    close();
    go({ compare: c === "previous_period" ? null : c, cfrom: null, cto: null });
  };
  const apply = () => {
    if (draft.to == null) return;
    close();
    if (touched) go({ compare: "custom", cfrom: draft.from, cto: draft.to });
  };
  const matchEnd = addDayKey(draft.from, n - 1) <= today ? addDayKey(draft.from, n - 1) : today;
  const len = draft.to == null ? null : daysBetween(draft.from, draft.to);
  return (
    <>
      <button ref={btn} type="button" className={`input ui-trigger ${open ? "open" : ""}`} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Compare with: ${COMPARE_LABELS[compare]}${compareRange ? `, ${fmtRange(compareRange)}` : ""}`} title={compareRange ? fmtRange(compareRange) : undefined} onClick={toggle}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); toggle(); } }}>
        <span className="muted">vs</span>
        {compare !== "custom" && <><span className="ui-long font-medium">{COMPARE_LABELS[compare]}</span><span className="ui-short font-medium">{COMPARE_SHORT[compare]}</span></>}
        {compareRange && <span className={compare === "custom" ? "font-medium" : "muted ui-dates"}>{fmtRange(compareRange)}</span>}
        <Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Compare with" className="ui-range-pop">
        <div className="ui-range" ref={body}>
          <div className="ui-range-side with-hints" role="group" aria-label="Compare with" onKeyDown={sideKeys}>
            {(Object.keys(COMPARE_LABELS) as Compare[]).map((c) => (
              <button key={c} type="button" autoFocus={c === current} tabIndex={c === current ? 0 : -1} aria-pressed={c === current} className={`ui-option ${c === current ? "selected" : ""}`} onClick={() => side(c)}>
                <span className="min-w-0 flex-1"><span className="ui-option-label">{COMPARE_LABELS[c]}</span><span className="ui-option-hint">{c === "custom" && touched ? "Press Apply to use these dates" : hints[c]}</span></span>
                <Check on={c === current} />
              </button>
            ))}
          </div>
          <div className="ui-range-main">
            <RangeEditor draft={draft} setDraft={setDraft} today={today} tone="compare" ghost={range} months={narrow ? 1 : 2} />
            <div className="mt-2">
              <span className="ui-legend"><i style={{ background: "var(--series-2)" }} />Comparison dates</span>
              <span className="ui-legend"><i style={{ boxShadow: "inset 0 -2px 0 var(--accent)", borderRadius: 0 }} />Dates you are viewing ({days(n)})</span>
            </div>
            <div className="ui-range-foot">
              <span className="ui-range-note" aria-live="polite">
                {len == null ? "Now pick the end date" : len === n ? `${days(len)}, same length as the dates you are viewing` : `${days(len)} compared with ${days(n)}`}
                {(len == null || len !== n) && draft.to !== matchEnd && <> · <button type="button" className="ui-link" onClick={() => setDraft({ from: draft.from, to: matchEnd })}>Make it {days(daysBetween(draft.from, matchEnd))}</button></>}
              </span>
              <button type="button" className="btn" onClick={close}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={draft.to == null} onClick={apply}>Apply</button>
            </div>
          </div>
        </div>
      </Popover>
    </>
  );
}

/**
 * A single date for forms. Shows our calendar instead of the browser's, sends YYYY-MM-DD under `name`, and when
 * `required` stops the form and opens itself if no date was picked.
 */
export function DateField({ name, defaultValue = "", today, max, required = false, ariaLabel, placeholder = "Pick a date", className = "" }: {
  name: string; defaultValue?: string; today: string; max?: string; required?: boolean; ariaLabel: string; placeholder?: string; className?: string;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const hidden = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [missing, setMissing] = useState(false);
  const latest = useRef(value);
  latest.current = value;

  useEffect(() => {
    const form = hidden.current?.form;
    if (!form) return;
    const submit = (e: Event) => {
      if (!required || latest.current) return;
      e.preventDefault();
      e.stopPropagation();
      setMissing(true);
      setOpen(true);
    };
    const reset = () => { setValue(defaultValue); setMissing(false); };
    form.addEventListener("submit", submit);
    form.addEventListener("reset", reset);
    return () => { form.removeEventListener("submit", submit); form.removeEventListener("reset", reset); };
  }, [required, defaultValue]);

  const set = (d: string) => { setValue(d); setMissing(false); setOpen(false); btn.current?.focus(); };
  return (
    <>
      <input ref={hidden} type="hidden" name={name} value={value} />
      <button ref={btn} type="button" className={`input ui-trigger ${open ? "open" : ""} ${className}`} aria-haspopup="dialog" aria-expanded={open} data-invalid={missing || undefined}
        aria-label={`${ariaLabel}: ${value ? fmtDay(value) : "no date picked"}`} onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}>
        <CalendarIcon />
        <span className={`flex-1 truncate ${value ? "" : "muted"}`}>{value ? fmtDay(value) : placeholder}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label={ariaLabel} className="ui-date-pop">
        {missing && <p className="mb-2 text-xs text-[var(--bad-text)]" role="alert">Pick a date to continue.</p>}
        <div className="ui-range-inputs"><DayInput label="Type a date or pick one below" value={value || null} today={today} max={max} onCommit={set} /></div>
        <Calendar from={value || null} to={value || null} onPick={set} today={today} max={max} months={1} autoFocus label={ariaLabel} />
        <div className="ui-range-foot">
          {!required && value && <button type="button" className="ui-link mr-auto text-xs" onClick={() => { setValue(""); setOpen(false); btn.current?.focus(); }}>Clear</button>}
          {(!max || today <= max) && <button type="button" className="btn" onClick={() => set(today)}>Today</button>}
        </div>
      </Popover>
    </>
  );
}
