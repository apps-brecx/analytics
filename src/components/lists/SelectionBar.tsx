"use client";
import { useRef, useState } from "react";
import type { ListKind } from "@/lib/list-kinds";
import { Popover } from "@/components/ui/Popover";
import { KIND } from "@/lib/list-kinds";
import { downloadTicked } from "@/lib/table-csv";
import { ListPicker } from "./ListPicker";
import { AnalyzeTogether } from "@/components/site/AnalyzeTogether";
import { clearSelection, useSelection } from "./selection";

/** Floats at the bottom of the page while rows are ticked: how many, "Add to list", and Clear. */
export function SelectionBar() {
  const s = useSelection();
  // While the menu is open it works on the rows ticked when it opened, and stays up after adding (which clears the ticks)
  // so it can say what happened and link to the list.
  const [open, setOpen] = useState<{ kind: ListKind; ids: string[] } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const cur = open ?? (s.kind && s.ids.length ? { kind: s.kind, ids: s.ids } : null);
  if (!cur) return null;
  const k = KIND[cur.kind], n = cur.ids.length;
  return (
    <div className="sel-bar" role="region" aria-label="Ticked rows">
      <span className="font-semibold tabular-nums">{n.toLocaleString()}<span className="hidden sm:inline"> {n === 1 ? k.one : k.many}</span> {open && !s.ids.length ? "added" : "selected"}</span>
      {cur.kind === "session" && !open && n >= 2 && <AnalyzeTogether ids={cur.ids} onStarted={() => clearSelection()} />}
      <button ref={btn} type="button" className="btn btn-primary" aria-expanded={!!open} aria-haspopup="dialog" onClick={() => setOpen((o) => (o ? null : cur))}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M8 3v10M3 8h10" /></svg>
        Add to list
      </button>
      {!open && <button type="button" className="btn" onClick={() => downloadTicked(k.many)} title="Download the ticked rows as a spreadsheet file (CSV)">Download</button>}
      <button type="button" className="btn" onClick={() => { setOpen(null); clearSelection(); }}>Clear</button>
      <Popover open={!!open} onClose={() => setOpen(null)} anchor={btn} label="Add to list" className="ui-menu-pop lists-pop">
        {open && <ListPicker kind={open.kind} ids={open.ids} onAdded={() => clearSelection()} />}
      </Popover>
    </div>
  );
}
