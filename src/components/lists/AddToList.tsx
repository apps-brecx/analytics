"use client";
import { useRef, useState } from "react";
import { Popover } from "@/components/ui/Popover";
import { KIND, type ListKind } from "@/lib/list-kinds";
import { ListPicker } from "./ListPicker";

/** "+ List" on a record page (an order, customer, product, ad, visitor or recording): add this one record to a list. */
export function AddToList({ kind, id, ids, label = "Add to list", small = false, className }: { kind: ListKind; id?: string; ids?: string[]; label?: string; small?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const all = ids ?? (id ? [id] : []);
  if (!all.length) return null;
  return (
    <>
      <button ref={btn} type="button" className={className ?? `btn ${small ? "btn-sm" : ""}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}
        title={`Save ${all.length === 1 ? `this ${KIND[kind].one}` : `these ${KIND[kind].many}`} to one of your lists`}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M8 3v10M3 8h10" /></svg>
        {label}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Add to list" className="ui-menu-pop lists-pop">
        {open && <ListPicker kind={kind} ids={all} />}
      </Popover>
    </>
  );
}
