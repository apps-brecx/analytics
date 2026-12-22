"use client";
import { useEffect, useRef, useState } from "react";

/** How many rows a long list shows at first, and how many each "Show more" adds. */
export const PAGE_ROWS = 50;

/** "Showing 50 of 322 · Show 50 more" under a long table. Nothing when everything is shown. */
export function MoreButton({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="flex items-center justify-center gap-3 border-t border-[var(--grid)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
      <span>Showing {shown.toLocaleString("en-US")} of {total.toLocaleString("en-US")}</span>
      <button type="button" className="btn btn-sm" onClick={onMore}>Show {Math.min(PAGE_ROWS, total - shown).toLocaleString("en-US")} more</button>
    </div>
  );
}

/**
 * Wraps a server-rendered table and lists its body rows a page at a time, so a long list doesn't make the page
 * dozens of screens tall. Rows past the limit stay in the page (search, sorting and column filters still see them), just hidden.
 * `first` = how many to show before "Show more", for lists meant to be short.
 */
export function MoreRows({ children, first = PAGE_ROWS }: { children: React.ReactNode; first?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(first);
  const [total, setTotal] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const apply = () => {
      const rows = [...el.querySelectorAll<HTMLTableRowElement>(".tw > table > tbody > tr:not([data-col-hide])")];
      rows.forEach((r, i) => { r.style.display = i < limit ? "" : "none"; });
      setTotal(rows.length);
    };
    apply();
    // Sorting by a column heading reorders the rows: keep showing the first ones. Column filters mark rows data-col-hide: count only the rest.
    const watch = new MutationObserver(apply);
    el.querySelectorAll(".tw > table > tbody").forEach((b) => watch.observe(b, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-col-hide"] }));
    return () => watch.disconnect();
  }, [limit]);
  return <div ref={box} className="more-rows">{children}<MoreButton shown={Math.min(limit, total)} total={total} onMore={() => setLimit(limit + PAGE_ROWS)} /></div>;
}
