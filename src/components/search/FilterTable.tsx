"use client";
// A table with a search box above it that hides the rows that don't match, as you type.
// Every word has to appear in the row's text (any order); the search is kept in the address as ?find=.
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageSearch } from "./PageSearch";

export type FilterRow = { key: string; find: string; node: React.ReactNode };

export function FilterTable({ head, rows, colSpan, empty, toolbar, placeholder, label, noun, allHref }: {
  head: React.ReactNode; rows: FilterRow[]; colSpan: number; empty: React.ReactNode; toolbar?: React.ReactNode;
  placeholder: string; label: string; noun: [one: string, many: string];
  /** Where "search everything" goes; the typed text is added to the end. */
  allHref?: string;
}) {
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("find") ?? "");
  const words = useMemo(() => q.toLowerCase().split(/\s+/).filter(Boolean), [q]);
  const shown = useMemo(() => (words.length ? rows.filter((r) => { const s = r.find.toLowerCase(); return words.every((w) => s.includes(w)); }) : rows), [rows, words]);

  useEffect(() => {
    const t = setTimeout(() => {
      const u = new URL(window.location.href);
      if (q.trim()) u.searchParams.set("find", q.trim()); else u.searchParams.delete("find");
      window.history.replaceState(window.history.state, "", u);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const term = q.trim();
  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <PageSearch value={q} onChange={setQ} placeholder={placeholder} label={label} className="mr-2 sm:w-72" />
        {toolbar}
      </div>
      <table className="data">
        <thead>{head}</thead>
        <tbody>
          {shown.map((r) => <Fragment key={r.key}>{r.node}</Fragment>)}
          {!rows.length && <tr><td colSpan={colSpan} className="muted">{empty}</td></tr>}
          {rows.length > 0 && !shown.length && <tr><td colSpan={colSpan} className="muted">No {noun[1]} in this table match &ldquo;{term}&rdquo;.</td></tr>}
        </tbody>
      </table>
      {term && (
        <p className="muted mt-2 text-xs">
          {shown.length.toLocaleString()} of {rows.length.toLocaleString()} {rows.length === 1 ? noun[0] : noun[1]} match.
          {allHref && <> <Link className="rec-link" href={`${allHref}${encodeURIComponent(term)}`}>Search every {noun[0]} for &ldquo;{term}&rdquo;</Link>, including ones with no sales in these dates.</>}
        </p>
      )}
    </>
  );
}
