import { prisma } from "./db";
import { PRESETS, presetRange, previousPeriod, previousYear, sameTimeOfDay, todayKey, type Preset, type Range } from "./tz";
import { daysBetween, isDayKey } from "./days";
import { ALL_MODELS, WINDOWS, type Model } from "./attribution";
import { savedDates } from "./users";

export type Filters = {
  preset: Preset;
  range: Range;
  compare: "previous_period" | "previous_year" | "custom" | "none";
  compareRange: Range | null;  // for "custom" these are the dates picked on the calendar (cfrom / cto in the URL)
  today: string;               // today's day key in the store's time zone
  channels: string[];          // included sales channel keys
  allChannels: { key: string; name: string; included: boolean; orderCount: number }[];
  model: Model;
  window: number;              // attribution window days
};

type SP = Record<string, string | string[] | undefined>;
const overlaps = (a: Range, b: Range) => a.from <= b.to && b.from <= a.to;
const dayCount = (r: Range) => daysBetween(r.from, r.to);
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function getFilters(input: SP): Promise<Filters> {
  // What the address says wins. Anything it leaves out (dates, model, lookback, each on its own) is what this
  // person picked last (remembered per person and browser), so changing pages never forgets a choice.
  let sp = input;
  const noDates = one(input.range) === undefined && one(input.compare) === undefined;
  if (noDates || one(input.model) === undefined || one(input.window) === undefined) {
    const saved = await savedDates();
    if (saved) {
      sp = { ...input };
      if (noDates) for (const k of ["range", "from", "to", "compare", "cfrom", "cto"]) { if (saved[k]) sp[k] = saved[k]; }
      if (one(input.model) === undefined && saved.model) sp.model = saved.model;
      if (one(input.window) === undefined && saved.window) sp.window = saved.window;
    }
  }
  const p = one(sp.range) as Preset | undefined;
  const preset: Preset = p && (PRESETS as readonly string[]).includes(p) ? p : "30d";
  const ordered = (a: string, b: string): Range => (a <= b ? { from: a, to: b } : { from: b, to: a });
  const from = one(sp.from), to = one(sp.to);
  const range: Range = preset === "custom" && isDayKey(from) && isDayKey(to) ? ordered(from, to) : presetRange(preset === "custom" ? "30d" : preset);
  const c = one(sp.compare), cfrom = one(sp.cfrom), cto = one(sp.cto);
  const picked = c === "custom" && isDayKey(cfrom) && isDayKey(cto) ? ordered(cfrom, cto) : null;
  // Comparison dates that overlap the dates being viewed compare sales with themselves (e.g. Dec 8-21 vs Dec 11-14
  // gave +330% orders), and remembered custom dates of a different length were picked for other dates. Both fall
  // back to the previous period. Custom dates the address spells out keep their length, whatever it is.
  const fromAddress = one(input.compare) !== undefined;
  const customCompare = picked && !overlaps(picked, range) && (fromAddress || dayCount(picked) === dayCount(range)) ? picked : null;
  const compare = customCompare ? "custom" : c === "previous_year" || c === "none" ? c : "previous_period";
  const whole = customCompare ?? (compare === "none" ? null : compare === "previous_year" ? previousYear(range) : previousPeriod(range));
  const compareRange = whole && sameTimeOfDay(whole, range);
  const allChannels = await prisma.salesChannel.findMany({ orderBy: { orderCount: "desc" } });
  const ch = one(sp.ch);
  const channels = ch ? ch.split(",").filter(Boolean) : allChannels.filter((x) => x.included).map((x) => x.key);
  const m = one(sp.model) as Model | undefined;
  const model: Model = m && (ALL_MODELS as readonly string[]).includes(m) ? m : "house";
  const w = Number(one(sp.window));
  const window = WINDOWS.includes(w) ? w : 30;
  return { preset, range, compare, compareRange, today: todayKey(), channels, allChannels, model, window };
}

/** Rebuild a query string for links that keep the current filters. */
export function qs(f: Filters, over: Record<string, string | null> = {}): string {
  const p = new URLSearchParams();
  p.set("range", f.preset);
  if (f.preset === "custom") { p.set("from", f.range.from); p.set("to", f.range.to); }
  if (f.compare !== "previous_period") p.set("compare", f.compare);
  if (f.compare === "custom" && f.compareRange) { p.set("cfrom", f.compareRange.from); p.set("cto", f.compareRange.to); }
  if (f.model !== "house") p.set("model", f.model);
  if (f.window !== 30) p.set("window", String(f.window));
  for (const [k, v] of Object.entries(over)) { if (v == null) p.delete(k); else p.set(k, v); }
  const s = p.toString();
  return s ? `?${s}` : "";
}
