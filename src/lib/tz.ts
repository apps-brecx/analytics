// Store-time-zone date helpers. Every report day runs midnight to midnight in
// the store's zone (America/New_York), like Shopify's own reports.
import { TZDate } from "@date-fns/tz";
import { addDays, differenceInCalendarDays, format, startOfMonth, startOfQuarter, startOfYear } from "date-fns";

export const STORE_TZ = process.env.STORE_TZ || "America/New_York";

/** YYYY-MM-DD of an instant, in the store zone. */
export function dayKey(d: Date): string {
  return format(new TZDate(d, STORE_TZ), "yyyy-MM-dd");
}

/** UTC instant of local midnight starting the given YYYY-MM-DD in the store zone. */
export function startOfDayUtc(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(new TZDate(y, m - 1, d, 0, 0, 0, STORE_TZ).getTime());
}

export function todayKey(now = new Date()): string {
  return dayKey(now);
}

export function addDayKey(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return format(addDays(new Date(Date.UTC(y, m - 1, d, 12)), n), "yyyy-MM-dd");
}

export function daysBetween(from: string, to: string): number {
  const p = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, 12)); };
  return differenceInCalendarDays(p(to), p(from)) + 1;
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDayKey(d, 1)) out.push(d);
  return out;
}

export type Range = { from: string; to: string }; // inclusive day keys

export const PRESETS = ["today", "yesterday", "7d", "14d", "30d", "90d", "mtd", "qtd", "ytd", "custom"] as const;
export type Preset = (typeof PRESETS)[number];

export function presetRange(preset: Preset, now = new Date()): Range {
  const t = todayKey(now);
  const local = new TZDate(now, STORE_TZ);
  switch (preset) {
    case "today": return { from: t, to: t };
    case "yesterday": { const y = addDayKey(t, -1); return { from: y, to: y }; }
    case "7d": return { from: addDayKey(t, -6), to: t };
    case "14d": return { from: addDayKey(t, -13), to: t };
    case "90d": return { from: addDayKey(t, -89), to: t };
    case "mtd": return { from: format(startOfMonth(local), "yyyy-MM-dd"), to: t };
    case "qtd": return { from: format(startOfQuarter(local), "yyyy-MM-dd"), to: t };
    case "ytd": return { from: format(startOfYear(local), "yyyy-MM-dd"), to: t };
    default: return { from: addDayKey(t, -29), to: t };
  }
}

export function previousPeriod(r: Range): Range {
  const n = daysBetween(r.from, r.to);
  return { from: addDayKey(r.from, -n), to: addDayKey(r.from, -1) };
}

export function previousYear(r: Range): Range {
  const shift = (s: string) => `${Number(s.slice(0, 4)) - 1}${s.slice(4)}`;
  return { from: shift(r.from), to: shift(r.to) };
}

/** [startUtc, endUtcExclusive) for a day-key range. */
export function utcBounds(r: Range): { gte: Date; lt: Date } {
  return { gte: startOfDayUtc(r.from), lt: startOfDayUtc(addDayKey(r.to, 1)) };
}
