// The "previous page" behind every back button.
//
// Each browser tab keeps a trail of the dashboard pages it went through (in sessionStorage), and every history
// entry carries its place on that trail. A back button then knows the page you really came from (Live now, a
// customer, Meta Ads...) and goes there with the browser's own back, so that page comes back exactly as you left
// it: its address (dates, sales channels, filters, tab) and where you had scrolled to.
// Changing a page's own address (a filter, a tab, the dates) stays on the same trail step, so "back" always
// means the previous page, not the previous filter.
// A page opened on its own (a pasted link, a bookmark, a new tab) has nothing behind it: its back button then
// goes to the page it naturally belongs under, such as All recordings.
// Browser only: every function here is called from effects and click handlers.

export type TrailEntry = { k: string; url: string; label?: string; /** how far down you had scrolled when you left */ y?: number };

const STORE = "sa_back_trail_v1";
const MARK = "__saStep"; // this entry's place on the trail, kept in history.state
const VIEW = "__saView"; // on-page choices (Live now's filters, the open person...) saved with the entry
const EVENT = "sa-back-trail";
const MAX = 400;

let cur: number | null = null; // the trail step the page on screen belongs to
let lastHref: string | null = null;
let carry: Record<string, unknown> = {}; // this entry's own keys, put back if Next.js rewrites the entry's state
let goingBack: { to: number; left: number } | null = null;
let navLabels: Record<string, string> = {};

/** Pages whose address names the record they show: these query values make it a different page. */
const RECORD_PARAMS: Record<string, string[]> = {
  "/journeys": ["order", "visitor"],
  "/products/sku": ["sku"],
  "/products/item": ["title"],
};

/** Which page an address is. Changing the dates, filters or tab of a page keeps it the same page. */
export function pageKey(pathname: string, search: string) {
  const names = RECORD_PARAMS[pathname];
  if (!names) return pathname;
  const sp = new URLSearchParams(search);
  const id = names.map((n) => (sp.get(n) ? `${n}=${sp.get(n)}` : "")).filter(Boolean).join("&");
  return id ? `${pathname}?${id}` : pathname;
}

function load(): { trail: TrailEntry[]; cur: number | null } {
  try {
    const x = JSON.parse(sessionStorage.getItem(STORE) ?? "null");
    if (x && Array.isArray(x.trail)) return { trail: x.trail, cur: typeof x.cur === "number" ? x.cur : null };
  } catch { /* storage off or damaged: start again */ }
  return { trail: [], cur: null };
}
function save(trail: TrailEntry[]) {
  try { sessionStorage.setItem(STORE, JSON.stringify({ trail, cur })); } catch { /* full or off: back buttons fall back to the parent page */ }
}
// When the browser goes back to a page Next.js no longer holds in memory (after a reload, or a while later), Next.js
// fetches it again and rewrites the entry's state without our keys before the page shows. The state the browser
// handed over with the back step still has them, so keep it until the page is on screen.
let popped: { href: string; state: Record<string, unknown> } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (e) => {
    const st = (e.state as Record<string, unknown> | null) ?? {};
    popped = { href: window.location.href, state: Object.fromEntries([MARK, VIEW].filter((k) => st[k] !== undefined).map((k) => [k, st[k]])) };
  });
}
// Where the page on screen is scrolled to, saved on its trail step when you leave it.
let lastY = 0;
let held = false; // a link was clicked: keep the place it was clicked from, whatever scrolling the next page does
if (typeof window !== "undefined") {
  window.addEventListener("scroll", () => {
    // Only while the address is still the page's own: once you click away, the jump to the top belongs to the next page.
    if (!held && window.location.pathname + window.location.search === lastHref) lastY = window.scrollY;
  }, { passive: true });
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href]");
    if (!a || a.getAttribute("target") === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey) return;
    lastY = window.scrollY;
    held = true;
    setTimeout(() => { held = false; }, 4000); // a link that went nowhere
  }, true);
}

/** Put a page you came back to at the place you left it, once it is tall enough. The browser does this itself
 *  when the page is still in memory; this covers a page that had to load again. Stops as soon as you scroll. */
function restoreScroll(y: number) {
  let stopped = false, tries = 0;
  const evs = ["wheel", "touchstart", "keydown", "mousedown"] as const;
  const stop = () => { stopped = true; evs.forEach((e) => window.removeEventListener(e, stop)); };
  evs.forEach((e) => window.addEventListener(e, stop, { passive: true }));
  const step = () => {
    if (stopped) return;
    if (Math.abs(window.scrollY - y) < 4 && tries > 2) return stop();
    if (document.documentElement.scrollHeight - window.innerHeight >= y - 4) window.scrollTo(0, y);
    if (++tries < 40) setTimeout(step, 75); else stop();
  };
  requestAnimationFrame(step);
}

function state(): Record<string, unknown> {
  const st = (window.history.state as Record<string, unknown> | null) ?? {};
  if (popped && popped.href === window.location.href && st[MARK] === undefined) return { ...st, ...popped.state };
  return st;
}
function writeState(extra: Record<string, unknown>) {
  try { window.history.replaceState({ ...state(), ...extra }, ""); } catch { /* ignore */ }
  popped = null;
}

/** This tab was opened on this page from outside the dashboard: a typed or pasted address, a bookmark, a new tab. */
function openedFresh() {
  if (window.history.length <= 1) return true;
  const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (nav && nav.type !== "navigate") return false; // reload or browser back/forward
  try { return !document.referrer || new URL(document.referrer).origin !== window.location.origin; } catch { return true; }
}

/** Menu pages' names ("Live now", "Recordings"...), given by the page frame. */
export function setNavLabels(labels: Record<string, string>) { navLabels = labels; }

/** Bring the trail up to date with the page on screen. Safe to call any number of times. */
export function syncTrail() {
  const href = window.location.pathname + window.location.search;
  const st = state();
  const raw = (window.history.state as Record<string, unknown> | null) ?? {};
  if (href === lastHref && raw[MARK] === cur && (carry[VIEW] === undefined || raw[VIEW] !== undefined)) return;
  const loaded = load();
  let trail = loaded.trail;
  if (cur == null) cur = loaded.cur;
  const left = lastHref != null ? cur : null, leftY = lastY; // the page you were just on, and its scroll
  held = false;
  let backY = 0;
  const k = pageKey(window.location.pathname, window.location.search);
  const mark = typeof st[MARK] === "number" ? (st[MARK] as number) : null;
  let m: number;
  if (mark != null && trail[mark]?.k === k) {
    m = mark; // browser back/forward or a reload: a step we already know
    trail[m].url = href;
    if (lastHref != null && m !== left) backY = trail[m].y ?? 0; // came back to it within this tab
    carry = { [MARK]: m, ...(st[VIEW] ? { [VIEW]: st[VIEW] } : {}) };
  } else if (href === lastHref && cur != null && trail[cur]?.k === k) {
    m = cur; // same entry, its state was rewritten (a refresh of the numbers): our keys go back on below
  } else {
    if (lastHref == null && openedFresh()) { trail = []; cur = null; }
    if (cur != null && trail[cur]?.k === k) m = cur; // same page, new address (dates, filters, tab)
    else { m = cur == null ? 0 : Math.min(cur + 1, trail.length); trail = trail.slice(0, m); }
    trail[m] = { k, url: href, label: trail[m]?.label ?? navLabels[window.location.pathname] };
    carry = { [MARK]: m };
  }
  if (left != null && left !== m && trail[left] && left < trail.length) trail[left].y = leftY;
  if (trail.length > MAX) { trail = [trail[m]]; m = 0; carry = { [MARK]: 0 }; }
  if (raw[MARK] !== m || (carry[VIEW] !== undefined && raw[VIEW] === undefined)) writeState(carry);
  cur = m;
  lastHref = href;
  save(trail);
  // A back button pressed on a page whose address changed (filters, tab) steps back past those changes too.
  if (goingBack) {
    if (m > goingBack.to && goingBack.left-- > 0) { window.history.back(); return; }
    goingBack = null;
  }
  if (backY > 0) restoreScroll(backY);
  window.dispatchEvent(new Event(EVENT));
}

/** Where this page's back button goes: the page before it in this tab, or null when it was opened on its own. */
export function previousPage(): (TrailEntry & { step: number }) | null {
  const { trail } = load();
  if (cur == null || cur < 1 || window.history.length <= 1) return null;
  const t = trail[cur - 1];
  if (!t || t.k === "/signin") return null;
  return { ...t, step: cur - 1 };
}

/** Name the page on screen, for the back button of the next page. */
export function nameThisPage(label: string) {
  const { trail } = load();
  if (cur == null || !trail[cur] || trail[cur].label === label) return;
  trail[cur].label = label;
  save(trail);
}

export function goBackTo(step: number) {
  goingBack = { to: step, left: 25 };
  window.history.back();
}

export function onTrailChange(fn: () => void) {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}

/** An on-page choice saved with this history entry, so going back to the page brings it back. */
export function readView<T>(key: string): T | undefined {
  const v = state()[VIEW] as Record<string, unknown> | undefined;
  return v && key in v ? (v[key] as T) : undefined;
}
export function writeView(key: string, value: unknown) {
  const view = { ...((state()[VIEW] as Record<string, unknown> | undefined) ?? {}), [key]: value };
  carry = { ...carry, [VIEW]: view };
  writeState({ [VIEW]: view });
}
