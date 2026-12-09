import { prisma } from "./db";
import { PRESETS, presetRange, previousPeriod, previousYear, type Preset, type Range } from "./tz";
import { ALL_MODELS, WINDOWS, type Model } from "./attribution";

export type Filters = {
  preset: Preset;
  range: Range;
  compare: "previous_period" | "previous_year" | "none";
  compareRange: Range | null;
  channels: string[];          // included sales channel keys
  allChannels: { key: string; name: string; included: boolean; orderCount: number }[];
  model: Model;
  window: number;              // attribution window days
};

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function getFilters(sp: SP): Promise<Filters> {
  const p = one(sp.range) as Preset | undefined;
  const preset: Preset = p && (PRESETS as readonly string[]).includes(p) ? p : "30d";
  const from = one(sp.from), to = one(sp.to);
  const range: Range = preset === "custom" && from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) ? { from, to } : presetRange(preset === "custom" ? "30d" : preset);
  const c = one(sp.compare);
  const compare = c === "previous_year" || c === "none" ? c : "previous_period";
  const compareRange = compare === "none" ? null : compare === "previous_year" ? previousYear(range) : previousPeriod(range);
  const allChannels = await prisma.salesChannel.findMany({ orderBy: { orderCount: "desc" } });
  const ch = one(sp.ch);
  const channels = ch ? ch.split(",").filter(Boolean) : allChannels.filter((x) => x.included).map((x) => x.key);
  const m = one(sp.model) as Model | undefined;
  const model: Model = m && (ALL_MODELS as readonly string[]).includes(m) ? m : "house";
  const w = Number(one(sp.window));
  const window = WINDOWS.includes(w) ? w : 30;
  return { preset, range, compare, compareRange, channels, allChannels, model, window };
}

/** Rebuild a query string for links that keep the current filters. */
export function qs(f: Filters, over: Record<string, string | null> = {}): string {
  const p = new URLSearchParams();
  p.set("range", f.preset);
  if (f.preset === "custom") { p.set("from", f.range.from); p.set("to", f.range.to); }
  if (f.compare !== "previous_period") p.set("compare", f.compare);
  if (f.model !== "house") p.set("model", f.model);
  if (f.window !== 30) p.set("window", String(f.window));
  for (const [k, v] of Object.entries(over)) { if (v == null) p.delete(k); else p.set(k, v); }
  const s = p.toString();
  return s ? `?${s}` : "";
}
