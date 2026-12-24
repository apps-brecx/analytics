"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Select, type Option } from "@/components/ui/Select";
import { RangeFilter, rangeText, type RangeDef } from "./RangeFilter";
import { useBusy } from "@/components/shell/RouteBusy";
import { fullSearch } from "@/lib/address-mask";
export type { RangeDef } from "./RangeFilter";

export type FilterDef = { key: string; label: string; options: Option[] };

/**
 * Recordings filters: which visits to show, then the most used ones in one row, every other fact about a visit under "More filters".
 * Each is a dropdown whose first choice is "Any"; picking one changes the address (so a filtered view is a link)
 * and goes back to page 1. Filters in use show as pills that remove themselves when clicked.
 */
export function RecordingFilters({ views, view, sorts, sort, main, more, current, mainRanges = [], moreRanges = [] }: { views: Option[]; view: string; sorts: Option[]; sort: string; main: FilterDef[]; more: FilterDef[]; current: Record<string, string | null>; mainRanges?: RangeDef[]; moreRanges?: RangeDef[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useBusy(pending);
  const isOn = (r: RangeDef) => r.min != null || r.max != null;
  const moreOn = more.filter((d) => current[d.key]).length + moreRanges.filter(isOn).length;
  const [open, setOpen] = useState(moreOn > 0);

  function go(changes: Record<string, string | null>) {
    const sp = new URLSearchParams(fullSearch());
    for (const [k, v] of Object.entries(changes)) { if (v) sp.set(k, v); else sp.delete(k); }
    sp.delete("p");
    const q = sp.toString();
    start(() => router.push(`/site/sessions${q ? `?${q}` : ""}`, { scroll: false }));
  }
  const all = [...main, ...more];
  const active = all.filter((d) => current[d.key]);
  const ranges = [...mainRanges, ...moreRanges];
  const activeRanges = ranges.filter(isOn);
  const setRange = (r: RangeDef, min: number | null, max: number | null) => go({ [`${r.key}min`]: min == null ? null : String(+min.toFixed(2)), [`${r.key}max`]: max == null ? null : String(+max.toFixed(2)) });
  const range = (r: RangeDef) => <RangeFilter key={`${r.key}:${r.min}:${r.max}`} d={r} onApply={(min, max) => setRange(r, min, max)} />;
  const nameOf = (d: FilterDef) => d.options.find((o) => o.value === current[d.key])?.label ?? current[d.key];

  const select = (d: FilterDef) => (
    <Select key={d.key} ariaLabel={d.label} prefix={d.label} wide search={d.options.length > 10}
      className={`max-w-[20rem] ${current[d.key] ? "on" : ""}`}
      options={[{ value: "", label: "Any" }, ...d.options]} value={current[d.key] ?? ""} onChange={(v) => go({ [d.key]: v || null })} />
  );

  return (
    <section className={`card space-y-2 p-3 ${pending ? "opacity-70" : ""}`} aria-label="Filter recordings">
      <div className="one-row flex flex-wrap items-center gap-2">
        <Select ariaLabel="Which visits" prefix="Show" wide className={view ? "on" : ""} options={views} value={view} onChange={(v) => go({ show: v || null })} />
        {main.slice(0, 3).map(select)}
        {mainRanges.map(range)}
        {main.slice(3).map(select)}
        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Fewer filters" : `More filters${moreOn ? ` (${moreOn})` : ""}`}
        </button>
        <span className="sm:ml-auto"><Select ariaLabel="Order of the list" prefix="Sort" options={sorts} value={sort} onChange={(v) => go({ sort: v || null })} /></span>
      </div>
      {open && <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-2">{moreRanges.map(range)}{more.map(select)}</div>}
      {active.length + activeRanges.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-2 text-sm">
          <span className="muted">Showing visits with</span>
          {active.map((d) => (
            <button key={d.key} type="button" className="btn on" title="Remove this filter" onClick={() => go({ [d.key]: null })}>
              <span className="muted">{d.label}:</span> {nameOf(d)} <span aria-hidden>×</span>
            </button>
          ))}
          {activeRanges.map((r) => (
            <button key={r.key} type="button" className="btn on" title="Remove this filter" onClick={() => setRange(r, null, null)}>
              <span className="muted">{r.label}:</span> {rangeText(r)} <span aria-hidden>×</span>
            </button>
          ))}
          <button type="button" className="link ml-1" onClick={() => go(Object.fromEntries([...all.map((d) => [d.key, null]), ...ranges.flatMap((r) => [[`${r.key}min`, null], [`${r.key}max`, null]])]))}>Clear all</button>
        </div>
      )}
    </section>
  );
}
