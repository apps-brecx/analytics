"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { fullSearch } from "@/lib/address-mask";
import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * One visible "something is loading" sign for the whole dashboard, so a click never looks like nothing happened:
 * a moving bar across the top of the window, and the page's current numbers dimmed with a sweep over them
 * until the new ones arrive (.app-main in the Shell; CSS in the "loading" block at the end of globals.css).
 *
 * It turns on for:
 * - any click on a link to another address in the dashboard (menu, tabs, table rows, sort and page links),
 *   until the address changes;
 * - any GET form being sent (full page load);
 * - any code that calls markNav() before router.push, or useBusy(pending) with a useTransition flag
 *   (filters, date pickers, "Apply", router.refresh()).
 *
 * Pages that open a new address also show their loading.tsx skeleton; this covers what that can't:
 * a change that stays on the same page (dates, filters, tabs, sort), where Next keeps the old page up.
 */

let count = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const snapshot = () => count > 0;

/** Turn the sign on. Returns the function that turns it off again (safe to call more than once). */
export function markBusy(): () => void {
  count++; emit();
  let done = false;
  return () => { if (done) return; done = true; count = Math.max(0, count - 1); emit(); };
}

// A navigation's busy mark ends when the address changes (RouteBusy below), or after a safety time.
let navEnd: (() => void) | null = null;
let navTimer: ReturnType<typeof setTimeout> | null = null;
const NAV_SAFETY_MS = 25_000;
function endNav() {
  if (navTimer) clearTimeout(navTimer);
  navTimer = null;
  navEnd?.(); navEnd = null;
}
/** Call right before router.push / router.replace to a different address. */
export function markNav() {
  if (!navEnd) navEnd = markBusy();
  if (navTimer) clearTimeout(navTimer);
  navTimer = setTimeout(endNav, NAV_SAFETY_MS);
}

/** Shows the sign while `on` is true. Pass the `pending` flag from useTransition. */
export function useBusy(on: boolean) {
  useEffect(() => (on ? markBusy() : undefined), [on]);
}

export function useIsBusy() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

function linkTarget(e: MouseEvent): URL | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
  let url: URL;
  try { url = new URL(a.href, location.href); } catch { return null; }
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return null;
  // Only a jump within the page, or the page you are on: nothing loads.
  if (url.pathname === location.pathname && url.search === fullSearch()) return null;
  return url;
}

export function RouteBusy() {
  const path = usePathname();
  const sp = useSearchParams();
  const busy = useIsBusy();
  const first = useRef(true);

  // The address changed: the new page is in, so a navigation's mark ends.
  const at = `${path}?${sp.toString()}`;
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    endNav();
  }, [at]);

  useEffect(() => {
    const click = (e: MouseEvent) => { if (linkTarget(e)) markNav(); };
    const submit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement | null;
      // GET forms load a new page; forms with a server action show their own button state (SubmitButton).
      if (!e.defaultPrevented && f && (f.method || "get").toLowerCase() === "get" && !f.target) markNav();
    };
    // Leaving through a full page load (plain link, form): nothing to end, the page goes away.
    document.addEventListener("click", click);
    document.addEventListener("submit", submit);
    // A page shown again from the browser's back cache must not keep an old mark.
    const show = (e: PageTransitionEvent) => { if (e.persisted) endNav(); };
    window.addEventListener("pageshow", show);
    return () => {
      document.removeEventListener("click", click);
      document.removeEventListener("submit", submit);
      window.removeEventListener("pageshow", show);
    };
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    if (busy) el.setAttribute("data-busy", ""); else el.removeAttribute("data-busy");
  }, [busy]);

  return (
    <div className="route-bar" data-on={busy ? "" : undefined} role="progressbar" aria-label="Loading" aria-hidden={!busy}>
      <span />
    </div>
  );
}
