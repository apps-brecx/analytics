// Day-key (YYYY-MM-DD) math with no time zone and no server dependency, so the
// browser (calendars, date pickers) and the server share one set of rules.

/**
 * Inclusive day keys. `until` (an ISO instant, set only on a comparison period) cuts the last day short: when the
 * selected dates run through today, the comparison stops at the same time of day, so part of today is never set
 * against a whole day.
 */
export type Range = { from: string; to: string; until?: string };

export const PRESETS = ["today", "yesterday", "7d", "14d", "30d", "90d", "mtd", "qtd", "ytd", "custom"] as const;
export type Preset = (typeof PRESETS)[number];

export const PRESET_LABELS: Record<Preset, string> = {
  today: "Today", yesterday: "Yesterday", "7d": "Last 7 days", "14d": "Last 14 days", "30d": "Last 30 days", "90d": "Last 90 days",
  mtd: "Month to date", qtd: "Quarter to date", ytd: "Year to date", custom: "Custom range",
};

const DAY = 86_400_000;
const utc = (day: string) => { const [y, m, d] = day.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const key = (t: number) => new Date(t).toISOString().slice(0, 10);
const pad = (n: number) => String(n).padStart(2, "0");

/** True for a real calendar day written YYYY-MM-DD (rejects 2026-02-30 and the like). */
export function isDayKey(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const y = Number(s.slice(0, 4));
  return y >= 1970 && y <= 2100 && key(utc(s)) === s;
}

export function addDayKey(day: string, n: number): string {
  return key(utc(day) + n * DAY);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / DAY) + 1;
}

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDayKey(d, 1)) out.push(d);
  return out;
}

/** The dates a preset covers when "today" (in the store's time zone) is the given day. */
export function rangeForPreset(preset: Preset, today: string): Range {
  const y = today.slice(0, 4), m = Number(today.slice(5, 7));
  switch (preset) {
    case "today": return { from: today, to: today };
    case "yesterday": { const d = addDayKey(today, -1); return { from: d, to: d }; }
    case "7d": return { from: addDayKey(today, -6), to: today };
    case "14d": return { from: addDayKey(today, -13), to: today };
    case "90d": return { from: addDayKey(today, -89), to: today };
    case "mtd": return { from: `${today.slice(0, 8)}01`, to: today };
    case "qtd": return { from: `${y}-${pad(Math.floor((m - 1) / 3) * 3 + 1)}-01`, to: today };
    case "ytd": return { from: `${y}-01-01`, to: today };
    default: return { from: addDayKey(today, -29), to: today };
  }
}

/**
 * The same weekdays, as many whole weeks back as it takes not to overlap the range:
 * Fri-Mon compares with last week's Fri-Mon, 10 days back 14, 30 days back 35.
 * Same length as the range, so totals stay comparable.
 */
export function previousPeriod(r: Range): Range {
  const back = Math.ceil(daysBetween(r.from, r.to) / 7) * 7;
  return { from: addDayKey(r.from, -back), to: addDayKey(r.to, -back) };
}

export function previousYear(r: Range): Range {
  // Feb 29 has no twin the year before; use Feb 28.
  const shift = (s: string) => { const d = `${Number(s.slice(0, 4)) - 1}${s.slice(4)}`; return key(utc(d)) === d ? d : `${d.slice(0, 8)}28`; };
  return { from: shift(r.from), to: shift(r.to) };
}

// ---- months (YYYY-MM), for calendars ----

export const monthOf = (day: string) => day.slice(0, 7);

export function addMonths(month: string, n: number): string {
  const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
}

export function daysInMonth(month: string): number {
  return Number(addDayKey(`${addMonths(month, 1)}-01`, -1).slice(8));
}

/** 0 = Sunday … 6 = Saturday. */
export const weekday = (day: string) => new Date(utc(day)).getUTCDay();

/** Same day of the month n months away, clamped to that month's length (Jan 31 + 1 month = Feb 28). */
export function addMonthsToDay(day: string, n: number): string {
  const m = addMonths(monthOf(day), n);
  return `${m}-${pad(Math.min(Number(day.slice(8)), daysInMonth(m)))}`;
}

// ---- display and typed input ----

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const monthShort = (i: number) => MONTHS[i];
/** "December 2026" */
export const monthLabel = (month: string) => `${MONTHS_LONG[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
/** "Dec 14, 2026" (or "Dec 14" when the year is left out). */
export function fmtDay(day: string, withYear = true): string {
  return `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}${withYear ? `, ${day.slice(0, 4)}` : ""}`;
}
/** A chart point's name: "2026-12-16" -> "Dec 16" (long: "Dec 16, 2026"); hour key "15" -> "3pm" (long: "3pm to 4pm"). */
export function pointLabel(key: string, by: "day" | "hour" = "day", long = false): string {
  if (by === "hour") {
    const h = Number(key), name = (x: number) => `${x % 12 === 0 ? 12 : x % 12}${x % 24 < 12 ? "am" : "pm"}`;
    return long ? `${name(h)} to ${name(h + 1)}` : name(h);
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? fmtDay(key, long) : key;
}
/** "Monday, December 14, 2026", for screen readers. */
export function fmtDayLong(day: string): string {
  return `${WEEKDAYS_LONG[weekday(day)]}, ${MONTHS_LONG[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}, ${day.slice(0, 4)}`;
}
/** A month key "2026-08" -> "Aug 2026". */
export function fmtMonth(month: string): string {
  return /^\d{4}-\d{2}$/.test(month) ? `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}` : month;
}
/** "12-21 23:00" (month-day hour) -> "Dec 21, 11pm". */
export function fmtMonthDayHour(key: string): string {
  const m = /^(\d{2})-(\d{2}) (\d{2})/.exec(key);
  if (!m) return key;
  const h = Number(m[3]);
  return `${MONTHS[Number(m[1]) - 1]} ${Number(m[2])}, ${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "am" : "pm"}`;
}
/** "Nov 15 – Dec 14, 2026", "Dec 28, 2025 – Jan 3, 2026", or one day as "Dec 14, 2026". */
export function fmtRange(r: Range): string {
  if (r.from === r.to) return fmtDay(r.from);
  return `${fmtDay(r.from, r.from.slice(0, 4) !== r.to.slice(0, 4))} – ${fmtDay(r.to)}`;
}

/** Reads a typed date: 2026-12-03, 12/3/2026, 12/3/26, 12/3, "Dec 3, 2026", "Dec 3", "3 Dec 2026". Null when it is not a date. */
export function parseDayInput(text: string, today: string): string | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return null;
  const thisYear = Number(today.slice(0, 4));
  const year = (v: string | undefined) => (v == null ? thisYear : v.length <= 2 ? 2000 + Number(v) : Number(v));
  const make = (y: number, m: number, d: number) => { const k = `${y}-${pad(m)}-${pad(d)}`; return isDayKey(k) ? k : null; };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return make(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(s);
  if (m) return make(year(m[3]), Number(m[1]), Number(m[2]));
  const mon = (w: string) => MONTHS.findIndex((x) => w.startsWith(x.toLowerCase())) + 1;
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(s);
  if (m && mon(m[1])) return make(year(m[3]), mon(m[1]), Number(m[2]));
  m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9})\.?(?:,? (\d{4}))?$/.exec(s);
  if (m && mon(m[2])) return make(year(m[3]), mon(m[2]), Number(m[1]));
  return null;
}
