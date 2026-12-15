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

  if (done) {
    return (
      <div className="w-72 max-w-full p-3 text-sm" role="status">
        <div className="font-medium">{done.added ? `Added ${done.added.toLocaleString()} to “${done.name}”` : `Already on “${done.name}”`}</div>
        <div className="muted mt-0.5 text-xs">The list now has {done.total.toLocaleString()} {done.total === 1 ? k.one : k.many}.</div>
        <Link href={`/lists/${done.listId}`} className="btn btn-sm mt-2">Open the list</Link>
      </div>
    );
  }
  const n = ids.length;
  return (
    <div className="w-72 max-w-full">
      <div className="muted px-3 pb-1 pt-2.5 text-xs font-semibold">Add {n === 1 ? `this ${k.one}` : `${n.toLocaleString()} ${k.many}`} to</div>
      <div className="ui-list" role="list">
        {lists === null && !err && <div className="muted px-2 py-1.5 text-sm">Loading your lists…</div>}
        {lists?.map((l) => (
          <button key={l.id} type="button" className="ui-option" disabled={busy} onClick={() => add({ listId: l.id })}>
            <span className="min-w-0 flex-1"><span className="ui-option-label">{l.name}</span>{l.shared && <span className="ui-option-hint">Shared with the team</span>}</span>
            <span className="muted text-xs tabular-nums">{l.count.toLocaleString()}</span>
          </button>
        ))}
        {lists && !lists.length && <div className="muted px-2 py-1 text-xs">You have no {k.one} lists yet. Name one below.</div>}
      </div>
      <form className="flex gap-1.5 border-t border-[var(--border)] p-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add({ newName: name }); }}>
        <label className="sr-only" htmlFor={`new-list-${kind}`}>New list name</label>
        <input ref={input} id={`new-list-${kind}`} className="input min-w-0 flex-1" placeholder="Name a new list" title={`For example “${EXAMPLE[kind]}”`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !name.trim()}>Create</button>
      </form>
      {err && <div className="px-3 pb-2 text-xs text-[var(--bad-text)]" role="alert">{err}</div>}
    </div>
  );
}

const EXAMPLE: Record<ListKind, string> = {
  order: "Big holiday orders", customer: "Bundle buyers", product: "Watch for restock", ad: "Ads to pause", visitor: "Came back 3+ times", session: "Left at checkout",
};
