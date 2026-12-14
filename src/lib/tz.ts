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

/** [startUtc, endUtcExclusive) for a day-key range. */
export function utcBounds(r: Range): { gte: Date; lt: Date } {
  return { gte: startOfDayUtc(r.from), lt: startOfDayUtc(addDayKey(r.to, 1)) };
}
