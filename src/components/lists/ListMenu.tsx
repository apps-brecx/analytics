"use client";
import { useRef, useState } from "react";
import { Chevron, Popover } from "@/components/ui/Popover";
import { SubmitButton } from "@/components/SubmitButton";

/** "Rename or delete" on a list page: the same menu style as the rest of the site, with a second click to confirm a delete. */
export function ListMenu({ id, name, many, rename, remove }: { id: string; name: string; many: string; rename: (f: FormData) => Promise<void>; remove: (f: FormData) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className={`input ui-trigger ${open ? "open" : ""}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => { setSure(false); setOpen((o) => !o); }}>
        Rename or delete<Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Rename or delete this list" className="ui-menu-pop">
        <div className="mb-2 text-xs"><span className="muted">List name</span></div>
        <form action={async (f) => { await rename(f); setOpen(false); }} className="flex items-center gap-2">
          <input type="hidden" name="list" value={id} />
          <input name="name" className="input min-w-0 flex-1" defaultValue={name} maxLength={80} aria-label="List name" />
          <SubmitButton className="btn btn-primary" pending="Saving…">Rename</SubmitButton>
        </form>
        <div className="mt-3 border-t border-[var(--border)] pt-3">
          {sure ? (
            <form action={remove} className="flex items-center justify-between gap-2">
              <input type="hidden" name="list" value={id} />
              <span className="text-sm">Delete “{name}”?</span>
              <span className="flex gap-2">
                <button type="button" className="btn" onClick={() => setSure(false)}>Keep it</button>
                <SubmitButton className="btn btn-primary" pending="Deleting…">Delete</SubmitButton>
              </span>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="muted text-xs">The {many} on it are not touched.</span>
              <button type="button" className="ui-link text-sm" onClick={() => setSure(true)}>Delete list</button>
            </div>
          )}
        </div>
      </Popover>
    </>
  );
}
