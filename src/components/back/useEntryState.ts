"use client";
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { readView, writeView } from "@/lib/back-trail";

/**
 * Like useState, but the value is saved with the browser's history entry: coming back to the page with a back
 * button brings back the same choice (a filter, the open person, a tab). Opening the page fresh starts from `initial`.
 * Only a change you make is saved, so the first render (and React's development double run) never overwrites it.
 */
export function useEntryState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [v, setV] = useState<T>(initial);
  useEffect(() => {
    const saved = readView<T>(key);
    if (saved !== undefined) setV(saved);
  }, [key]);
  const set = useCallback<Dispatch<SetStateAction<T>>>((u) => setV((prev) => {
    const next = typeof u === "function" ? (u as (p: T) => T)(prev) : u;
    writeView(key, next);
    return next;
  }), [key]);
  return [v, set];
}
