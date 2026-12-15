"use client";
// Which rows are ticked on this page, shared by every checkbox and the "Add to list" bar (no provider needed).
// Ticks hold one kind of record at a time: ticking an order after some recordings starts a fresh selection.
import { useSyncExternalStore } from "react";
import type { ListKind } from "@/lib/list-kinds";

type Sel = { kind: ListKind | null; ids: string[] };
let sel: Sel = { kind: null, ids: [] };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const EMPTY: Sel = { kind: null, ids: [] };

export function useSelection(): Sel { return useSyncExternalStore(subscribe, () => sel, () => EMPTY); }
export function isPicked(kind: ListKind, id: string) { return sel.kind === kind && sel.ids.includes(id); }

export function toggle(kind: ListKind, id: string) {
  const base = sel.kind === kind ? sel.ids : [];
  sel = { kind, ids: base.includes(id) ? base.filter((x) => x !== id) : [...base, id] };
  if (!sel.ids.length) sel = EMPTY;
  emit();
}
/** Tick or untick a whole group (the box in a table's header). */
export function setMany(kind: ListKind, ids: string[], on: boolean) {
  const base = sel.kind === kind ? sel.ids : [];
  const ids2 = on ? [...new Set([...base, ...ids])] : base.filter((x) => !ids.includes(x));
  sel = ids2.length ? { kind, ids: ids2 } : EMPTY;
  emit();
}
export function clearSelection() { sel = EMPTY; emit(); }
