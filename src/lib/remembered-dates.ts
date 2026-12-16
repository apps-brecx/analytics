// The date range and comparison a person last looked at, kept so every page (and a reload) opens on the same dates.
// Shared by the server (reading) and the browser (writing), so no server-only imports here.
import { PRESETS, isDayKey } from "./days";

/** Keeps only valid date settings, as a query string ("range=7d&compare=previous_year"). */
export function cleanDates(input: Record<string, unknown>): string {
  const p = new URLSearchParams();
  const range = String(input.range ?? "");
  if (!(PRESETS as readonly string[]).includes(range)) return "";
  p.set("range", range);
  if (range === "custom") {
    if (!isDayKey(String(input.from)) || !isDayKey(String(input.to))) return "";
    p.set("from", String(input.from)); p.set("to", String(input.to));
  }
  const c = String(input.compare ?? "previous_period");
  if (c === "custom") {
    if (isDayKey(String(input.cfrom)) && isDayKey(String(input.cto))) { p.set("compare", c); p.set("cfrom", String(input.cfrom)); p.set("cto", String(input.cto)); }
  } else if (c === "previous_year" || c === "none" || c === "previous_period") p.set("compare", c);
  return p.toString();
}


/** The dates an address shows, or "" if it has none. A missing comparison means the default (previous period). */
export function datesFromAddress(sp: URLSearchParams): string {
  if (!sp.get("range")) return "";
  const d: Record<string, string> = {};
  for (const k of ["range", "from", "to", "compare", "cfrom", "cto"]) { const v = sp.get(k); if (v) d[k] = v; }
  return cleanDates(d);
}

/** Cookie name for one person's dates on this browser ("_" when nobody is signed in). */
export const datesCookieName = (userId: string | null) => `sa_d_${userId ?? "_"}`;

/** Browser only: keep these dates for this person on this browser (cookie) and on the server (for their other browsers). */
export function rememberDatesInBrowser(userId: string | null, dates: string) {
  if (!dates || typeof document === "undefined") return;
  setTabDates(dates);
  const name = datesCookieName(userId);
  const cur = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
  if (cur !== undefined && safeDecode(cur) === dates) return; // already kept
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
