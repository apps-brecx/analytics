// Menu links keep what you picked. Two parts, both browser only:
//  1. The header filters the page you're on shows (dates, comparison, model, lookback). Every menu link carries
//     them, so the next page opens on exactly the same filters, whatever the server or the browser cached.
//  2. Each menu page's own filters (Recordings filters, Visitors filters, sort orders...), kept per person on this
//     browser, so going back to that page from the menu shows it the way you left it. Page numbers aren't kept.
import { useSyncExternalStore } from "react";

/** The header filters: carried on every menu link instead of being remembered per page. */
export const HEADER_KEYS = ["range", "from", "to", "compare", "cfrom", "cto", "model", "window"];
/** Never kept: where you were in a long list, one-off messages, and a channel or promotion picked on another page. */
const NOT_KEPT = new Set(["p", "ch", "promo", "err", "ok", "saved", "setup", "out", "next", "mailer_err"]);
/** Pages where "page" is a page number rather than a filter. */
const PAGE_IS_NUMBER = new Set(["/journeys"]);

/** Filters remembered from before that now have a page of their own (My cards was a tab of Reports). */
const MOVED = new Set(["/reports?tab=cards"]);

let header = "";
let who = "_";
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key?.startsWith("sa_pf:")) l(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
};

const key = (path: string) => `sa_pf:${who}:${path}`;

/** The page's own filters from an address: everything but the header filters and the things never kept. */
export function pageFilters(path: string, sp: URLSearchParams): string {
  const p = new URLSearchParams();
  sp.forEach((v, k) => {
    if (HEADER_KEYS.includes(k) || NOT_KEPT.has(k) || !v) return;
    if (k === "page" && PAGE_IS_NUMBER.has(path)) return;
    p.append(k, v);
  });
  p.sort();
  return p.toString();
}

/** Called on every page shown: what its header filters are, and (for menu pages) what its own filters are. */
export function notePage(opts: { userId: string | null; headerQs: string; path: string; sp: URLSearchParams; menuPages: string[] }) {
  let dirty = false;
  const w = opts.userId ?? "_";
  if (w !== who) { who = w; dirty = true; }
  const h = opts.headerQs.replace(/^\?/, "");
  if (h !== header) { header = h; dirty = true; }
  if (opts.menuPages.includes(opts.path)) {
    const mine = pageFilters(opts.path, opts.sp);
    try {
      if ((localStorage.getItem(key(opts.path)) ?? "") !== mine) {
        if (mine) localStorage.setItem(key(opts.path), mine); else localStorage.removeItem(key(opts.path));
        dirty = true;
      }
    } catch { /* storage off: menu links still carry the header filters */ }
  }
  if (dirty) changed();
}

/** A menu page's address with the current header filters and that page's own remembered filters (or the ones in the address, when it has any). */
export function navHref(href: string): string {
  const [path, given] = href.split("?");
  const p = new URLSearchParams(header);
  let own = given ?? "";
  if (!given) try { own = localStorage.getItem(key(path)) ?? ""; } catch { /* none */ }
  new URLSearchParams(own).forEach((v, k) => { if (!HEADER_KEYS.includes(k) && !MOVED.has(`${path}?${k}=${v}`)) p.append(k, v); });
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

/** For menu links: the bare address while the page is drawn on the server, the full one once the browser has it. */
export function useNavHref(href: string): string {
  return useSyncExternalStore(subscribe, () => navHref(href), () => href);
}
