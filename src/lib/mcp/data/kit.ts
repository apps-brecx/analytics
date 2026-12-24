// What every data tool for AI apps shares: the shape of a tool, the inputs most of them take, and how an answer is
// written out (plain JSON, contact details dropped, long lists cut with a note saying so).
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { WINDOWS } from "../../attribution";
import { BLOCKED_COLUMNS, hideContacts } from "../../chat/sql";
import { isDayKey } from "../../days";
import type { Filters } from "../../filters";
import { daysBetween, previousPeriod, previousYear, sameTimeOfDay, type Range } from "../../tz";

/** `viewer`: whose sign-in the app was let in with, for the reports and lists only they may open. */
export type Ctx = { filters: Filters; viewer: string | null };
export type DataTool = { name: string; title: string; about: string; input: z.ZodObject; run: (input: Record<string, unknown>, ctx: Ctx) => Promise<unknown> };

type Shape = z.ZodRawShape;
/** Declare one tool; `run` gets its input already checked. */
export function tool<S extends Shape>(name: string, title: string, about: string, shape: S, run: (i: z.infer<z.ZodObject<S>>, ctx: Ctx) => Promise<unknown>): DataTool {
  return { name, title, about, input: z.object(shape), run: run as DataTool["run"] };
}

// ---------------------------------------------------------------- inputs (kept short: a few hundred tools repeat them)

const day = z.string().refine(isDayKey, "use a real date, YYYY-MM-DD");
export const dates = { from: day.describe("First day, YYYY-MM-DD"), to: day.describe("Last day, included") };
export const channels = z.array(z.string()).optional().describe("Sales channel keys; default: the usual ones");
export const compare = z.enum(["previous_period", "previous_year", "none"]).optional().describe("Default previous_period");
export const lookback = z.union(WINDOWS.map((w) => z.literal(w)) as [z.ZodLiteral<number>, z.ZodLiteral<number>]).optional().describe("Lookback in days, default 30");
export const limit = z.number().int().min(1).max(500).optional().describe("Most rows per list, default 50");
export const device = z.enum(["all", "mobile", "desktop"]).optional();

export function rangeOf(i: { from: string; to: string }): Range {
  const r = { from: i.from, to: i.to };
  if (r.from > r.to) throw new Error("`from` is after `to`.");
  if (daysBetween(r.from, r.to) > 1100) throw new Error("Range too long: three years at most per call.");
  return r;
}
/** The dates to compare with, cut at the same time of day when the range ends today, as on the dashboard. */
export function compareOf(r: Range, how?: string): Range | null {
  const whole = how === "none" ? null : how === "previous_year" ? previousYear(r) : previousPeriod(r);
  return whole && sameTimeOfDay(whole, r);
}
/** A record without the parts only a page draws. */
export const without = <T extends object, K extends keyof T>(o: T, ...keys: K[]): Omit<T, K> => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k as K))) as Omit<T, K>;
export const chans = (i: { channels?: string[] }, ctx: Ctx) => i.channels ?? ctx.filters.channels;
export const div = (a: number, b: number) => (b ? a / b : null);

// ---------------------------------------------------------------- answers

// Contact details and keys (as for the database tool), and what only a web page needs.
const DROP = new Set([...BLOCKED_COLUMNS, "href", "thumbnail", "imageUrl", "userAgent", "clickId", "netKey", "deviceKey", "phoneKey", "saidEmail", "linkToken", "linkPassword"].map((k) => k.toLowerCase()));
const MAX_CHARS = 90_000; // Claude reads about 150,000 characters of one answer, other apps fewer

const DAYS = 1100; // days, weeks and months are kept whole: a cut one would read as "no sales"
const overTime = (v: unknown[]) => { const x = v[0]; return !!x && typeof x === "object" && ("day" in x || "month" in x || "date" in x); };

function plain(v: unknown, max: number, path: string, cut: string[], days = DAYS): unknown {
  if (v == null || typeof v === "boolean") return v ?? null;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : null;
  if (typeof v === "string") return hideContacts(v);
  if (typeof v === "bigint") return Number(v);
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (Prisma.Decimal.isDecimal(v)) return v.toNumber();
  if (v instanceof Map) return plain([...v.keys()].every((k) => typeof k === "string") ? Object.fromEntries(v) : [...v], max, path, cut, days);
  if (v instanceof Set) return plain([...v], max, path, cut, days);
  if (Array.isArray(v)) {
    const most = overTime(v) ? Math.max(days, max) : max;
    if (v.length > most) cut.push(`${path || "list"}: first ${most} of ${v.length}`);
    return v.slice(0, most).map((x) => plain(x, max, path, cut, days));
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as object)) {
    if (DROP.has(k.toLowerCase()) || x === undefined || typeof x === "function") continue;
    out[k] = plain(x, max, path ? `${path}.${k}` : k, cut, days);
  }
  return out;
}

/** How long a tool's lists may be: 50 unless asked otherwise where it takes a limit, whole where it doesn't. */
export const rowsFor = (t: DataTool, input: Record<string, unknown>) => ("limit" in t.input.shape ? Number(input.limit) || 50 : DAYS);

/** The answer as text, with every cut list named so nobody takes a part for the whole. */
export function written(value: unknown, max = 50): string {
  for (let n = max, days = DAYS; ; n = Math.floor(n / 2), days = Math.floor(days / 2)) {
    const cut: string[] = [];
    const body = plain(value, n, "", cut, days);
    const text = JSON.stringify(cut.length ? { shortened: [...new Set(cut)].slice(0, 20), data: body } : body);
    if (text.length <= MAX_CHARS) return text;
    if (n <= 1) return JSON.stringify({ shortened: ["The answer was too long and is cut off here. Ask for fewer days or one record."], text: text.slice(0, MAX_CHARS) });
  }
}
