"use client";
import type { ListKind } from "@/lib/list-kinds";
import { setMany, toggle, useSelection } from "./selection";

/** A tick box for one row. Clicking it never opens the row's link. */
export function SelectBox({ kind, id, label = "Select" }: { kind: ListKind; id: string; label?: string }) {
  const s = useSelection();
  const on = s.kind === kind && s.ids.includes(id);
  return (
    <input type="checkbox" className="sel-box" data-sel-id={id} checked={on} aria-label={label}
      onClick={(e) => e.stopPropagation()} onChange={() => toggle(kind, id)} />
  );
}

/** The ids whose rows a column filter isn't hiding (see TableSort). */
function unfiltered(el: HTMLElement, ids: string[]): string[] {
  const hidden = new Set(Array.from(el.closest("table")?.querySelectorAll<HTMLElement>("tr[data-col-hide] [data-sel-id]") ?? []).map((x) => x.dataset.selId));
  return hidden.size ? ids.filter((i) => !hidden.has(i)) : ids;
}

/** The tick box in a table header: ticks every row shown. */
export function SelectAll({ kind, ids, label = "Select all shown" }: { kind: ListKind; ids: string[]; label?: string }) {
  const s = useSelection();
  const picked = s.kind === kind ? ids.filter((i) => s.ids.includes(i)).length : 0;
  const all = ids.length > 0 && picked === ids.length;
  return (
    <input type="checkbox" className="sel-box" checked={all} aria-label={label} disabled={!ids.length}
      ref={(el) => { if (el) el.indeterminate = picked > 0 && !all; }}
      onChange={(e) => { const mine = unfiltered(e.currentTarget, ids), had = s.kind === kind && mine.every((i) => s.ids.includes(i)); setMany(kind, mine, !had); }} />
  );
}
