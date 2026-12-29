// Clicking a day on a Home chart opens Home for just that day. This remembers the dates it was clicked from, so the
// chart can offer the way back ("Back to Last 30 days"). Browser storage only; the rest is plain address math.
import { PRESETS, PRESET_LABELS, fmtRange, isDayKey, type Preset } from "./days";

const KEY = "sa_chart_zoom";
const WIDER = "range=30d"; // a single day with nothing remembered (picked by hand, another device) opens out to this

/** Remember the dates (a page's "?range=..." string) a day was opened from. */
export function rememberZoom(day: string, keep: string) {
  const v = JSON.stringify({ day, from: keep.replace(/^\?/, "") });
  // This tab first, so two tabs on different days don't mix; the browser-wide copy covers a tab opened later.
  for (const s of ["sessionStorage", "localStorage"] as const) try { window[s].setItem(KEY, v); } catch { /* storage off: the wider default is offered */ }
}

/** The dates this day was opened from, or null when it wasn't opened from a chart. */
export function zoomedFrom(day: string): string | null {
  for (const s of ["sessionStorage", "localStorage"] as const) {
    try {
      const v = JSON.parse(window[s].getItem(KEY) ?? "null");
      if (v?.day === day && typeof v.from === "string") return v.from;
    } catch { /* storage off or damaged */ }
  }
  return null;
}

/** Where "zoom out" goes from a page on a single day (`keep` = its filters): the earlier dates, with today's choice of model and lookback. */
export function zoomOut(keep: string, from: string | null): { href: string; label: string } {
  const q = new URLSearchParams(keep.replace(/^\?/, ""));
  let was = new URLSearchParams(from ?? WIDER);
  const range = was.get("range") as Preset | null;
  const a = was.get("from"), b = was.get("to");
  const custom = range === "custom" && isDayKey(a) && isDayKey(b);
  if (!range || !(PRESETS as readonly string[]).includes(range) || (range === "custom" && !custom)) was = new URLSearchParams(WIDER);
  for (const k of ["range", "from", "to"]) { const v = was.get(k); if (v) q.set(k, v); else q.delete(k); }
  // Hand-picked comparison dates belong to the dates they were picked for.
  const cmp = q.get("compare");
  if (cmp === "custom" || (!cmp && was.get("compare") === "custom")) {
    for (const k of ["compare", "cfrom", "cto"]) { const v = was.get(k); if (v) q.set(k, v); else q.delete(k); }
  }
  return { href: `/?${q}`, label: custom ? fmtRange({ from: a!, to: b! }) : PRESET_LABELS[was.get("range") as Preset] };
}
