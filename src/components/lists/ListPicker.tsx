"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { addToList, listsForPicker, type PickerList } from "@/app/actions/lists";
import { KIND, type ListKind } from "@/lib/list-kinds";

type Done = { listId: string; name: string; added: number; total: number };

/**
 * The inside of the "Add to list" menu: this person's lists of the same kind, and a box to start a new one.
 * After adding it says how many went on and links to the list.
 */
export function ListPicker({ kind, ids, onAdded }: { kind: ListKind; ids: string[]; onAdded?: (d: Done) => void }) {
  const [lists, setLists] = useState<PickerList[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const k = KIND[kind];

  useEffect(() => {
    let live = true;
    listsForPicker(kind).then((r) => { if (!live) return; if (r.ok) { setLists(r.lists); if (!r.lists.length) setTimeout(() => input.current?.focus(), 0); } else setErr(r.error); })
      .catch(() => live && setErr("Could not load your lists. Try again."));
    return () => { live = false; };
  }, [kind]);

  async function add(target: { listId?: string; newName?: string }) {
    setBusy(true); setErr(null);
    try {
      const r = await addToList({ ...target, kind, ids });
      if (r.ok) { setDone(r); onAdded?.(r); } else setErr(r.error);
    } catch { setErr("That did not save. Try again."); }
    setBusy(false);
  }

  // Laid out like the site's other menus (Sales channels, account): a small grey heading, rows that tint on hover,
  // and a name box with the blue button at the bottom.
  if (done) {
    return (
      <div role="status">
        <div className="text-sm font-medium">{done.added ? `Added ${done.added.toLocaleString()} to “${done.name}”` : `Already on “${done.name}”`}</div>
        <div className="muted mt-0.5 text-xs">The list now has {done.total.toLocaleString()} {done.total === 1 ? k.one : k.many}.</div>
        <div className="mt-3 flex justify-end"><Link href={`/lists/${done.listId}`} className="btn btn-primary">Open the list</Link></div>
      </div>
    );
  }
  const n = ids.length;
  return (
    <div>
      <div className="mb-2 text-xs"><span className="muted">Add {n === 1 ? `this ${k.one}` : `${n.toLocaleString()} ${k.many}`} to a list</span></div>
      <div className="max-h-72 space-y-0.5 overflow-auto">
        {lists === null && !err && <p className="muted py-1 text-sm">Loading your lists…</p>}
        {lists?.map((l) => (
          <button key={l.id} type="button" disabled={busy} onClick={() => add({ listId: l.id })}
            className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1.5 text-left text-sm hover:bg-[var(--surface-2)] disabled:opacity-60">
            <span className="min-w-0 truncate">{l.name}{l.shared && <span className="muted text-xs"> · shared</span>}</span>
            <span className="muted shrink-0 text-xs tabular-nums">{l.count.toLocaleString()} {l.count === 1 ? k.one : k.many}</span>
          </button>
        ))}
        {lists && !lists.length && <p className="muted py-1 text-sm">No {k.one} lists yet. Name your first one below.</p>}
      </div>
      <form className="mt-3 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add({ newName: name }); }}>
        <input ref={input} className="input min-w-0 flex-1" placeholder="New list name" aria-label="New list name" title={`For example “${EXAMPLE[kind]}”`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? "Adding…" : "Create"}</button>
      </form>
      {err && <p className="mt-2 text-xs text-[var(--bad-text)]" role="alert">{err}</p>}
    </div>
  );
}

const EXAMPLE: Record<ListKind, string> = {
  order: "Big holiday orders", customer: "Bundle buyers", product: "Watch for restock", ad: "Ads to pause", visitor: "Came back 3+ times", session: "Left at checkout",
};
