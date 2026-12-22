"use client";
import { useMemo, useState } from "react";
import { Popover, useNarrow } from "./Popover";
import { RangeSlider } from "./RangeSlider";
import { cellsKind, isOff, rangeStops, valueOptions, type ColumnFilter, type FilterCell } from "@/lib/table-filter";

/** The filter icon at the right edge of every column heading; blue while the column is filtered. */
export const FUNNEL = "M2 4.2h12M4.4 8h7.2M6.6 11.8h2.8";

/** For tables that draw their own headings (the Orders list). Every other table gets the same button from TableSort. */
export function FilterButton({ name, on, onOpen }: { name: string; on: boolean; onOpen: (el: HTMLButtonElement) => void }) {
  return (
    <button type="button" className="col-filter" data-on={on ? "" : undefined} aria-label={`Filter ${name}`} title={`Filter ${name}`} aria-haspopup="dialog"
      onClick={(e) => { e.stopPropagation(); onOpen(e.currentTarget); }}>
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden><path d={FUNNEL} /></svg>
    </button>
  );
}

const MOST = 200; // options drawn at once; typing narrows the rest

export type SortDir = "asc" | "desc";
/** Sorting said in words, first the way a click on the heading sorts. */
const SORTS: Record<"text" | "number" | "date", [SortDir, string][]> = {
  text: [["asc", "A to Z"], ["desc", "Z to A"]],
  number: [["desc", "Highest first"], ["asc", "Lowest first"]],
  date: [["desc", "Newest first"], ["asc", "Oldest first"]],
};

/** What opens from a heading's funnel: the two ways to sort, then ticks for words or a range to drag for numbers and dates.
 *  Changes apply as you make them. */
export function ColumnFilterPop({ anchor, name, cells, value, onChange, onClose, shown, total, sort, onSort, about }: {
  anchor: React.RefObject<HTMLElement>; name: string; cells: FilterCell[]; value: ColumnFilter | null;
  onChange: (f: ColumnFilter | null) => void; onClose: () => void; shown: number; total: number;
  /** How this column is sorted now (null = by another column). */
  sort?: SortDir | null; onSort?: (d: SortDir) => void;
  /** What the column means: shown here on touch screens, which can't point at the heading. */
  about?: string;
}) {
  const kind = useMemo(() => (value?.type === "range" ? value.kind : value?.type === "values" ? "text" : cellsKind(cells)), [cells, value]);
  return (
    <Popover open onClose={onClose} anchor={anchor} label={name} className="col-pop">
      {about && <p className="col-about">{about}</p>}
      {onSort && <><div className="col-pop-head"><b>Sort {name}</b></div><div className="col-sort" role="group" aria-label={`Sort ${name}`}>
        {SORTS[kind].map(([d, label]) => <button key={d} type="button" className="btn" aria-pressed={sort === d} onClick={() => onSort(d)}>{label}</button>)}
      </div></>}
      <div className="col-pop-head"><b>Filter {name}</b>{!isOff(value) && <button type="button" className="ui-link" onClick={() => onChange(null)}>Clear</button>}</div>
      {kind === "text" ? <Values cells={cells} on={value?.type === "values" ? value.on : []} onChange={onChange} />
        : <Range name={name} cells={cells} kind={kind} value={value?.type === "range" ? value : null} onChange={onChange} />}
      <div className="col-pop-foot" role="status">{shown.toLocaleString("en-US")} of {total.toLocaleString("en-US")} rows</div>
    </Popover>
  );
}

function Values({ cells, on, onChange }: { cells: FilterCell[]; on: string[]; onChange: (f: ColumnFilter | null) => void }) {
  const [q, setQ] = useState("");
  const narrow = useNarrow(); // on a phone, don't cover the list with the keyboard straight away
  const all = useMemo(() => {
    const o = valueOptions(cells);
    // Something ticked that these rows no longer have (the dates changed) stays listed, so it can be unticked.
    return [...on.filter((v) => !o.some((x) => x.value === v)).map((value) => ({ value, n: 0, find: value.toLowerCase() })), ...o];
  }, [cells, on]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? all.filter((o) => words.every((w) => o.find.includes(w))) : all;
  const set = (v: string[]) => onChange(v.length ? { type: "values", on: v } : null);
  const allFound = found.length > 0 && found.every((o) => on.includes(o.value));
  const tickFound = () => set(allFound ? on.filter((v) => !found.some((o) => o.value === v)) : [...new Set([...on, ...found.map((o) => o.value)])]);
  return (
    <>
      {all.length > 7 && (
        <div className="ui-search">
          <input className="input w-full" type="text" autoFocus={!narrow} placeholder="Search" aria-label="Search this column" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && words.length && found.length && !allFound) tickFound(); }} />
        </div>
      )}
      <div className="ui-list col-pop-list">
        {words.length > 0 && found.length > 1 && <Tick on={allFound} label={`All ${found.length.toLocaleString("en-US")} matching`} onClick={tickFound} />}
        {found.slice(0, MOST).map((o) => (
          <Tick key={o.value} on={on.includes(o.value)} label={o.value} n={o.n} onClick={() => set(on.includes(o.value) ? on.filter((v) => v !== o.value) : [...on, o.value])} />
        ))}
        {found.length > MOST && <p className="muted px-2 py-1.5 text-xs">{(found.length - MOST).toLocaleString("en-US")} more. Search to find them.</p>}
        {!found.length && <p className="muted px-2 py-2">Nothing matches.</p>}
      </div>
    </>
  );
}

function Tick({ on, label, n, onClick }: { on: boolean; label: string; n?: number; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} className="ui-option" onClick={onClick}>
      <span className="col-tick" aria-hidden><svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5.2l2.1 2.1L8 3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
      <span className="ui-option-label min-w-0 flex-1" title={label}>{label}</span>
      {n != null && <span className="muted text-xs tabular-nums">{n.toLocaleString("en-US")}</span>}
    </button>
  );
}

function Range({ name, cells, kind, value, onChange }: {
  name: string; cells: FilterCell[]; kind: "number" | "date"; value: Extract<ColumnFilter, { type: "range" }> | null; onChange: (f: ColumnFilter | null) => void;
}) {
  const stops = useMemo(() => rangeStops(cells, kind), [cells, kind]);
  if (stops.length < 2) return <p className="muted px-3 py-3">{stops.length ? <>Every row has the same value: {stops[0].label}.</> : "This column is empty."}</p>;
  const last = stops.length - 1;
  let lo = 0, hi = last;
  if (value?.lo != null) { const i = stops.findIndex((s) => s.to >= value.lo!); lo = i < 0 ? last : i; }
  if (value?.hi != null) { hi = 0; stops.forEach((s, i) => { if (s.from <= value.hi!) hi = i; }); }
  hi = Math.max(lo, hi);
  const set = (l: number, h: number) => onChange(l === 0 && h === last ? null : { type: "range", kind, lo: l === 0 ? null : stops[l].from, hi: h === last ? null : stops[h].to });
  return (
    <div className="px-3 pb-3 pt-2">
      <div className="mb-1 flex justify-between gap-4 font-medium tabular-nums"><span>{stops[lo].label}</span><span>{stops[hi].label}</span></div>
      <RangeSlider count={stops.length} lo={lo} hi={hi} onChange={set} label={name} valueText={(i) => stops[i].label} />
    </div>
  );
}
