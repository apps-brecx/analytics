// Store-time-zone date helpers. Every report day runs midnight to midnight in
// the store's zone (America/New_York), like Shopify's own reports.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { addDayKey, rangeForPreset, type Preset, type Range } from "./days";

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

export { PRESETS, addDayKey, daysBetween, eachDay, previousPeriod, previousYear, type Preset, type Range } from "./days";

export function presetRange(preset: Preset, now = new Date()): Range {
  return rangeForPreset(preset, todayKey(now));
}

/** [startUtc, endUtcExclusive) for a day-key range; a range with `until` ends there. */
export function utcBounds(r: Range): { gte: Date; lt: Date } {
  const lt = startOfDayUtc(addDayKey(r.to, 1));
  const cut = r.until ? new Date(r.until) : null;
  return { gte: startOfDayUtc(r.from), lt: cut && cut < lt ? cut : lt };
}

/**
 * When the selected dates run through today, today is only partly over, so the comparison's last day is cut at the
 * same time of day (a Monday at 4:10 PM is set against last Monday up to 4:10 PM, not all of last Monday).
 */
export function sameTimeOfDay(compare: Range, range: Range, now = new Date()): Range {
  const today = todayKey(now);
  if (range.to !== today || compare.to >= today) return { from: compare.from, to: compare.to };
  const into = now.getTime() - startOfDayUtc(today).getTime();
  const start = startOfDayUtc(compare.to).getTime(), end = startOfDayUtc(addDayKey(compare.to, 1)).getTime();
  const until = Math.min(start + into, end);
  return until >= end ? { from: compare.from, to: compare.to } : { from: compare.from, to: compare.to, until: new Date(until).toISOString() };
}

/** "from:to" plus the cut, for keys of shared results. */
export function rangeKey(r: Range): string {
  return `${r.from}:${r.to}${r.until ? `@${r.until}` : ""}`;
}
