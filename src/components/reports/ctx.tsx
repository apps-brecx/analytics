"use client";
// What every Reports screen shares: the top bar's dates, comparison and sales channels (from the address, so the
// header pickers drive every chart), a way to change them (used by the AI), and the person's saved product lists.
import React, { createContext, useContext } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Ctx } from "./data";

export type ProductList = { id: string; name: string; values: string[]; labels: string[] };
type Value = { ctx: Ctx; productLists: ProductList[]; canAi: boolean };
const C = createContext<Value | null>(null);

export function ReportsProvider({ value, children }: { value: Value; children: React.ReactNode }) {
  return <C.Provider value={value}>{children}</C.Provider>;
}
export function useReports(): Value {
  const v = useContext(C);
  if (!v) throw new Error("ReportsProvider missing");
  return v;
}

export const compareName = (ctx: Ctx) => (ctx.compareMode === "previous_year" ? "last year" : ctx.compareMode === "custom" ? "the picked dates" : ctx.compareMode === "none" ? "before" : "the previous period");

export type TopOver = { range?: { preset: string; from?: string; to?: string } | null; compare?: string | null; extra?: Record<string, string | null>; path?: string };

/** Change the top bar's dates or comparison (as the header pickers do), keeping everything else in the address.
 *  With path, goes to that page with the same filters (so a new report opens on the dates the AI picked). */
export function useTopBar() {
  const router = useRouter(), here = usePathname(), sp = useSearchParams();
  return (over: TopOver) => {
    const u = new URLSearchParams(sp.toString());
    if (over.range) {
      u.set("range", over.range.preset);
      if (over.range.preset === "custom" && over.range.from && over.range.to) { u.set("from", over.range.from); u.set("to", over.range.to); } else { u.delete("from"); u.delete("to"); }
    }
    if (over.compare) { u.set("compare", over.compare); u.delete("cfrom"); u.delete("cto"); }
    for (const [k, v] of Object.entries(over.extra ?? {})) { if (v == null) u.delete(k); else u.set(k, v); }
    router.push(`${over.path ?? here}?${u.toString()}`, { scroll: !!over.path });
  };
}
