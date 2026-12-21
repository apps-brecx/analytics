// The date range, comparison, attribution model and lookback a person last looked at, kept so every page (and a reload) opens on the same dates.
// Shared by the server (reading) and the browser (writing), so no server-only imports here.
import { PRESETS, isDayKey } from "./days";
import { ALL_MODELS, WINDOWS } from "./attribution";

/** Keeps only valid settings, as a query string ("range=7d&compare=previous_year&model=markov").
 *  Dates (range + comparison), the attribution model and the lookback window are each kept on their own:
 *  a bad or missing one doesn't throw away the others. */
export function cleanDates(input: Record<string, unknown>): string {
  const p = new URLSearchParams();
  const range = String(input.range ?? "");
  const customOk = range !== "custom" || (isDayKey(String(input.from)) && isDayKey(String(input.to)));
  if ((PRESETS as readonly string[]).includes(range) && customOk) {
    p.set("range", range);
    if (range === "custom") { p.set("from", String(input.from)); p.set("to", String(input.to)); }
    const c = String(input.compare ?? "previous_period");
    if (c === "custom") {
      if (isDayKey(String(input.cfrom)) && isDayKey(String(input.cto))) { p.set("compare", c); p.set("cfrom", String(input.cfrom)); p.set("cto", String(input.cto)); }
      else p.set("compare", "previous_period");
    } else if (c === "previous_year" || c === "none" || c === "previous_period") p.set("compare", c);
    else p.set("compare", "previous_period");
  }
  const model = String(input.model ?? "");
  if ((ALL_MODELS as readonly string[]).includes(model)) p.set("model", model);
  const w = Number(input.window);
  if (WINDOWS.includes(w)) p.set("window", String(w));
  return p.toString();
}

const DATE_KEYS = ["range", "from", "to", "compare", "cfrom", "cto"];

/** The remembered settings an address shows, or "" if it has none. Dates count only with a range (a missing
 *  comparison means the default, previous period); model and lookback count whenever the address names them. */
export function datesFromAddress(sp: URLSearchParams): string {
  const d: Record<string, string> = {};
  if (sp.get("range")) for (const k of DATE_KEYS) { const v = sp.get(k); if (v) d[k] = v; }
  for (const k of ["model", "window"]) { const v = sp.get(k); if (v) d[k] = v; }
  return cleanDates(d);
}

/** What is kept after a page shows `shown`: its settings, and the earlier kept ones for anything it doesn't name. */
export function mergeDates(kept: string, shown: string): string {
  const a = new URLSearchParams(kept), b = new URLSearchParams(shown), out: Record<string, string> = {};
  const src = b.get("range") ? b : a;
  for (const k of DATE_KEYS) { const v = src.get(k); if (v) out[k] = v; }
  for (const k of ["model", "window"]) { const v = b.get(k) ?? a.get(k); if (v) out[k] = v; }
  return cleanDates(out);
}

/** Cookie name for one person's dates on this browser ("_" when nobody is signed in). */
export const datesCookieName = (userId: string | null) => `sa_d_${userId ?? "_"}`;

/** Browser only: keep these dates for this person on this browser (cookie) and on the server (for their other browsers). */
export function rememberDatesInBrowser(userId: string | null, shown: string) {
  if (!shown || typeof document === "undefined") return;
  setTabDates(shown);
  const name = datesCookieName(userId);
  const cur = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
  const dates = mergeDates(cur === undefined ? "" : safeDecode(cur), shown);
  if (!dates || (cur !== undefined && safeDecode(cur) === dates)) return; // already kept
  document.cookie = `${name}=${encodeURIComponent(dates)}; path=/; max-age=34560000; samesite=lax`;
  if (userId) fetch("/api/me/dates", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(new URLSearchParams(dates))), keepalive: true }).catch(() => {});
}

/**
 * The dates this browser tab last showed from its address. Kept in sessionStorage (one per tab, survives the
 * tab's own reloads and the page re-reads every minute), so a tab only saves dates when ITS dates change and
 * never puts its older dates back over dates picked since in another tab.
 */
const TAB_KEY = "sa_tab_dates";
export function tabDates(): string | null {
  try { return sessionStorage.getItem(TAB_KEY); } catch { return null; }
}
export function setTabDates(dates: string) {
  try { sessionStorage.setItem(TAB_KEY, dates); } catch { /* storage off: fine */ }
}

function safeDecode(v: string) {
  try { return decodeURIComponent(v); } catch { return v; }
}
