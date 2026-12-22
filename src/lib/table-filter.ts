// Narrowing a table by what its columns hold. Shared by the column filters (components/ui/ColumnFilter.tsx, TableSort.tsx),
// the Orders list, and the tests.
import { sortKey, columnKind, type Kind, type Key } from "./table-sort";

/** One cell, read for filtering. `label` is its first line; `values` are what the tick list offers for it (each chip on its own). */
export type FilterCell = { key: Key; label: string; values: string[]; text: string };

export type ColumnFilter =
  | { type: "values"; on: string[] }
  /** Inclusive, in the units of the cell's sort key. null = no limit on that side. */
  | { type: "range"; kind: "number" | "date"; lo: number | null; hi: number | null };

export const BLANK = "Blank";
const DAY = 86_400_000;
/** Most stops on the slider: enough to land where you want, few enough that each one can be hit. */
const MAX_STOPS = 60;

export function readCell(text: string, chips?: string[], sortText?: string): FilterCell {
  const key = sortKey(sortText ?? text);
  const label = (text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).find(Boolean)) ?? "";
  const values = !key && !chips?.length ? [BLANK] : chips?.length ? [...new Set(chips)] : [label || BLANK];
  return { key, label, values, text: text.replace(/\s+/g, " ").trim().toLowerCase() };
}

export const cellsKind = (cells: FilterCell[]): Kind => columnKind(cells.map((c) => c.key));

export function matches(c: FilterCell, f: ColumnFilter): boolean {
  if (f.type === "values") return !f.on.length || c.values.some((v) => f.on.includes(v));
  if (f.lo == null && f.hi == null) return true;
  return c.key != null && c.key.kind === f.kind && (f.lo == null || c.key.v >= f.lo) && (f.hi == null || c.key.v <= f.hi);
}

/** Nothing is narrowed: treat it as no filter at all. */
export const isOff = (f: ColumnFilter | null | undefined): boolean => !f || (f.type === "values" ? !f.on.length : f.lo == null && f.hi == null);

/** The tick list: every value in the column with how many rows have it, A to Z, blanks last. */
export function valueOptions(cells: FilterCell[]): { value: string; n: number; find: string }[] {
  const by = new Map<string, { value: string; n: number; find: string }>();
  for (const c of cells) for (const v of c.values) {
    const e = by.get(v);
    // With several values in a cell, only the value itself is searched; otherwise the cell's small print is searched too.
    const find = c.values.length > 1 ? v.toLowerCase() : c.text;
    if (e) { e.n++; if (e.find.length < 2000 && !e.find.includes(find)) e.find += `\n${find}`; } else by.set(v, { value: v, n: 1, find: `${v.toLowerCase()}\n${find}` });
  }
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return [...by.values()].sort((a, b) => Number(a.value === BLANK) - Number(b.value === BLANK) || order.compare(a.value, b.value));
}

/** The number at the start of a cell, as written there ("$1,234.50 ▲ 12%" -> "$1,234.50"). Lengths of time stay whole. */
export function numberLabel(label: string): string {
  if (/^\d+(\.\d+)?\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?|mo|months?|y|years?)\b/i.test(label)) return label;
  return /^[^\d]*\d[\d,]*(?:\.\d+)?(?:\s?%|x\b|×|[kmb]\b)?/i.exec(label)?.[0].trim() ?? label;
}

const dayLabel = (at: number, year: boolean) => new Date(at).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });

/** The slider's stops: values the column really has, smallest first. `from`/`to` = what choosing it as the lower/upper end means. */
export function rangeStops(cells: FilterCell[], kind: "number" | "date"): { from: number; to: number; label: string }[] {
  const by = new Map<number, string>();
  for (const c of cells) if (c.key?.kind === kind && !by.has(c.key.v)) by.set(c.key.v, c.label);
  const vals = [...by.keys()].sort((a, b) => a - b);
  let stops: { from: number; to: number; label: string }[];
  if (kind === "date" && vals.length && vals[0] >= DAY * 366 && Math.floor(vals[0] / DAY) !== Math.floor(vals[vals.length - 1] / DAY)) {
    const days = [...new Set(vals.map((v) => Math.floor(v / DAY) * DAY))];
    const years = new Date(days[0]).getUTCFullYear() !== new Date(days[days.length - 1]).getUTCFullYear();
    stops = days.map((d) => ({ from: d, to: d + DAY - 1, label: dayLabel(d, years) }));
  } else stops = vals.map((v) => ({ from: v, to: v, label: kind === "number" ? numberLabel(by.get(v)!) : by.get(v)! }));
  if (stops.length <= MAX_STOPS) return stops;
  // Too many to hit one by one: keep them evenly by rank, always with the smallest and the largest.
  const last = stops.length - 1;
  return [...new Set(Array.from({ length: MAX_STOPS }, (_, i) => Math.round((i / (MAX_STOPS - 1)) * last)))].map((i) => stops[i]);
}
