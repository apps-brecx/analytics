// Turns an engine result into what a chart draws: one series per (split value x number), with the comparison
// period alongside. Browser-safe, so the builder, share links and emails draw the same thing.
import { fmt } from "../format";
import type { Fmt } from "./catalog";
import type { Result } from "./engine";

export type ViewSeries = {
  id: string; metric: string; fmt: Fmt; good: "up" | "down" | "neutral"; label: string; split: string | null;
  values: (number | null)[]; prev: (number | null)[] | null; total: number | null; prevTotal: number | null; combined: boolean; others: boolean;
};
export type View = { keys: string[]; labels: string[]; series: ViewSeries[]; notes: string[]; across: Result["across"]; splitLabel: string | null };

export function toView(r: Result): View {
  const many = r.metrics.length > 1;
  const series: ViewSeries[] = [];
  for (const s of r.series) for (const m of r.metrics) {
    const label = s.kind === "all" ? m.label : many ? `${s.label} · ${m.label}` : s.label;
    series.push({
      id: `${s.key}~${m.key}`, metric: m.key, fmt: m.fmt, good: m.good, label, split: s.kind === "all" ? null : s.key,
      values: r.points.map((p) => p.values[s.key]?.[m.key] ?? null),
      prev: r.compare ? r.compare.points.map((p) => p.values[s.key]?.[m.key] ?? null) : null,
      total: r.totals[s.key]?.[m.key] ?? null, prevTotal: r.compare ? r.compare.totals[s.key]?.[m.key] ?? null : null,
      combined: s.kind === "combined", others: s.kind === "others",
    });
  }
  return { keys: r.points.map((p) => p.x), labels: r.points.map((p) => p.label), series, notes: r.notes, across: r.across, splitLabel: r.split?.label ?? null };
}

const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** A chart's rows as CSV (one column per series), with a Total row. */
export function toCsv(v: View, first = "Date"): string {
  const head = [first, ...v.series.map((s) => s.label)].map(q).join(",");
  const rows = v.labels.map((l, i) => [q(l), ...v.series.map((s) => (s.values[i] == null ? "" : String(Math.round(s.values[i]! * 10000) / 10000)))].join(","));
  const total = ["Total", ...v.series.map((s) => (s.total == null ? "" : String(Math.round(s.total * 10000) / 10000)))].join(",");
  return [head, ...rows, ...(v.labels.length > 1 ? [total] : [])].join("\n");
}

export const fmtV = (v: number | null | undefined, f: Fmt) => fmt(v, f);
