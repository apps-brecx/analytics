"use client";
import { useEffect, useRef, useState } from "react";
import { Popover } from "./Popover";
import { downloadTable } from "@/lib/table-csv";
import { hiddenCss, sameNames } from "@/lib/table-view";

type Saved = { off?: string[]; dense?: boolean; chg?: boolean };

/**
 * The buttons in a table's title bar: which columns show, tighter rows, change vs the comparison dates, download.
 * `table` is the DataTable's id. `cols` names every column in order ("" = no name, e.g. tick boxes); the first `lock` always show.
 * `off` = columns hidden until someone turns them on. `sets` = ready-made groups of columns ("Sales", "Profit").
 * `change`: the cells carry their change in `.cell-chg`; "on" shows it to start with, "off" hides it.
 * `only="columns"`: just the Columns button, for a table that shares its title bar with other controls.
 * It works by writing a small style sheet, so it never fights the page over the table's rows. Choices are kept in this browser.
 */
export function TableTools({ table, name, cols, lock = 1, off = [], sets, change, only }: {
  table: string; name: string; cols: string[]; lock?: number; off?: string[]; sets?: { label: string; cols: string[] }[]; change?: "on" | "off"; only?: "columns";
}) {
  const key = `table:${table}`;
  const [v, setV] = useState<Saved>({});
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { try { setV(JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}); } catch { /* private browsing */ } }, [key]);
  const save = (p: Saved) => { const n = { ...v, ...p }; setV(n); try { localStorage.setItem(key, JSON.stringify(n)); } catch { /* private browsing */ } };

  const free = cols.slice(lock).filter(Boolean);
  const hidden = (v.off ?? off).filter((c) => free.includes(c));
  const chg = v.chg ?? change === "on";
  const setOff = (s: { cols: string[] }) => free.filter((c) => !s.cols.includes(c));
  const css = [
    hiddenCss(table, cols, hidden),
    v.dense ? `#${table}{--row-y:4px}` : "",
    change && !chg ? `#${table} .cell-chg{display:none}` : "",
  ].join("");

  return (
    <div className="table-tools">
      <style dangerouslySetInnerHTML={{ __html: css }} />
      {sets && (
        <div className="seg" role="group" aria-label="Which columns to show">
          {sets.map((s) => { const on = sameNames(setOff(s), hidden); return <button key={s.label} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => save({ off: setOff(s) })}>{s.label}</button>; })}
        </div>
      )}
      {change && <button type="button" className={`btn ${chg ? "on" : ""}`} aria-pressed={chg} onClick={() => save({ chg: !chg })} title="Change vs the comparison dates picked at the top">Show change</button>}
      {!only && <button type="button" className={`btn tool-wide ${v.dense ? "on" : ""}`} aria-pressed={!!v.dense} onClick={() => save({ dense: !v.dense })} title="Fit more rows on the screen">Compact</button>}
      <button ref={btn} type="button" className="btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M6.2 3v10M9.8 3v10" /></svg>
        Columns <span className="muted tabular-nums">{free.length - hidden.length}/{free.length}</span>
      </button>
      {!only && <button type="button" className="btn tool-wide" onClick={() => downloadTable(table, name)} title="Download the rows and columns showing as a spreadsheet file (CSV)">Download</button>}
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Columns" className="cols-pop">
        <div className="cols-list">
          {free.map((c) => {
            const on = !hidden.includes(c);
            return (
              <button key={c} type="button" role="checkbox" aria-checked={on} className="ui-option" onClick={() => save({ off: on ? [...hidden, c] : hidden.filter((x) => x !== c) })}>
                <span className="col-tick" aria-hidden><svg width="9" height="9" viewBox="0 0 10 10"><path d="M1.5 5.2l2.4 2.3 4.6-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
                <span className="ui-option-label">{c}</span>
              </button>
            );
          })}
        </div>
        <div className="cols-foot">
          <button type="button" className="ui-link" onClick={() => save({ off: [] })}>Show all</button>
          <button type="button" className="ui-link" onClick={() => save({ off: undefined })}>Back to standard</button>
        </div>
      </Popover>
    </div>
  );
}
