// Each person's own side menu: the order of the sections and of the pages under them, pages hidden, and names
// changed. Saved in the Setting table under "side_menu:<viewer id>" (the signed-in person, else this browser).
// Pages added to the app later show up at the end of their group, so nobody misses a new page. No server imports:
// the editor in the browser uses this file too.
import { z } from "zod";

export const SIDE_MENU_KEY = "side_menu";
export const sideMenuKey = (viewer: string) => `${SIDE_MENU_KEY}:${viewer}`;
export const MAX_LABEL = 40;
/** A copy of the saved menu in the browser, only for the menu drawn while a page loads. The database copy wins. */
export const MENU_COOKIE = "sa_menu";

/** Read a cookie copy (menu or stars); anything unreadable is the standard one. */
export function parseMenuCookie(v: string | undefined): unknown {
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

/**
 * One line of the menu. `href` is the page it opens, and its key. With `subs` it has pages under it; `folder` means
 * its name only opens and closes them (Sales, Marketing...). `also` are pages that light it up without being listed.
 */
export type Section = { href: string; label: string; icon: string; subs?: [href: string, label: string][]; folder?: boolean; also?: string[] };
/** The two parts of the menu: the pages, in one list under the starred ones, and Settings at the bottom. */
export type Group = "main" | "setup";
export const GROUPS: Group[] = ["main", "setup"];
/** Always along the bottom on a phone, in the menu's order; the rest is behind "Menu". */
export const PHONE_BAR = ["/", "/live", "/site", "/reports"];
export type Menu = Record<Group, Section[]>;
/** A section as one person arranged it: hidden flags travel with it so the editor can show and undo them. */
export type MySub = { href: string; label: string; hidden: boolean; std: string };
export type MySection = { href: string; label: string; icon: string; hidden: boolean; std: string; folder?: boolean; also?: string[]; subs: MySub[] };
export type MyMenu = Record<Group, MySection[]>;

const href = z.string().regex(/^\/[a-z0-9/_-]*$/i).max(80);
const label = z.string().max(MAX_LABEL).optional();
const SubSaved = z.object({ href, label, hidden: z.boolean().optional() });
const SectionSaved = z.object({ href, label, hidden: z.boolean().optional(), subs: z.array(SubSaved).max(30).optional() });
const sections = z.array(SectionSaved).max(30);
export const SavedMenuSchema = z.object({ v: z.literal(2), main: sections, setup: sections });
export type SavedMenu = z.infer<typeof SavedMenuSchema>;
/** Menus saved before 22 Dec 2026, when the menu was one main list and a Setup list. */
const OldMenuSchema = z.object({ v: z.literal(1), main: sections, setup: sections });
type OldMenu = z.infer<typeof OldMenuSchema>;

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_LABEL);

/** Put saved entries first in their saved order (only ones that still exist), then anything new in the standard order. */
function arrange<T extends { href: string }, S extends { href: string }>(std: T[], saved: S[] | undefined): [T, S | undefined][] {
  const byHref = new Map(std.map((x) => [x.href, x]));
  const out: [T, S | undefined][] = [];
  const seen = new Set<string>();
  for (const s of saved ?? []) {
    const t = byHref.get(s.href);
    if (!t || seen.has(s.href)) continue;
    seen.add(s.href);
    out.push([t, s]);
  }
  for (const t of std) if (!seen.has(t.href)) out.push([t, undefined]);
  return out;
}

function group(std: Section[], saved: SavedMenu["main"] | undefined): MySection[] {
  return arrange(std, saved).map(([sec, s]) => ({
    href: sec.href, icon: sec.icon, std: sec.label, folder: sec.folder, also: sec.also,
    label: clean(s?.label) || sec.label, hidden: Boolean(s?.hidden),
    subs: arrange((sec.subs ?? []).map(([h, l]) => ({ href: h, label: l })), s?.subs).map(([sub, ss]) => ({
      href: sub.href, std: sub.label, label: clean(ss?.label) || sub.label, hidden: Boolean(ss?.hidden),
    })),
  }));
}

/** The order the pages had in the menu before 22 Dec 2026, to tell a page someone moved from one that was simply there. */
const OLD_ORDER = ["/", "/live", "/insights", "/orders", "/marketing", "/creative", "/email", "/journeys", "/attribution", "/products", "/customers", "/customers/ltv", "/customers/reorder", "/customers/after",
  "/site", "/site/sessions", "/site/visitors", "/site/pages", "/site/heatmaps", "/site/friction", "/funnel", "/lists", "/reports", "/costs", "/health", "/tracking", "/added", "/connections", "/ad-signals", "/settings"];

/**
 * An old saved menu in the new layout: names and hidden pages go with their page to wherever it is now, and pages that
 * someone had put in their own order keep that order inside their new group. The groups themselves are new, so they
 * start in the standard order.
 */
function carryOver(old: OldMenu, std: Menu): SavedMenu {
  type Was = { label?: string; hidden: boolean; at: number };
  const page = new Map<string, Was>(), section = new Map<string, Was>();
  let at = 0;
  for (const s of [...old.main, ...old.setup]) {
    const subs = s.subs ?? [];
    if (subs.length) section.set(s.href, { label: s.label, hidden: Boolean(s.hidden), at });
    for (const x of subs.length ? subs : [s]) page.set(x.href, { label: x.label, hidden: Boolean(s.hidden || x.hidden), at: at++ });
  }
  const keep = (w: Was | undefined) => ({ ...(w?.label ? { label: w.label } : {}), ...(w?.hidden ? { hidden: true } : {}) });
  /** The person's order for these pages when it differs from the old standard order; otherwise the new standard order. */
  const ordered = <T extends { href: string }>(list: T[]): T[] => {
    const had = list.filter((x) => page.has(x.href));
    const mine = [...had].sort((a, b) => page.get(a.href)!.at - page.get(b.href)!.at);
    const was = [...had].sort((a, b) => OLD_ORDER.indexOf(a.href) - OLD_ORDER.indexOf(b.href));
    if (mine.every((x, i) => x === was[i])) return list;
    return [...mine, ...list.filter((x) => !page.has(x.href))];
  };
  const one = (g: Group) => std[g].map((s) => {
    if (!s.subs?.length) { const w = page.get(s.href); return { href: s.href, ...keep(w && { ...w, label: section.get(s.href)?.label ?? w.label }) }; }
    const subs = ordered(s.subs.map(([h]) => ({ href: h }))).map((x) => ({ href: x.href, ...keep(page.get(x.href)) }));
    // A section that was hidden as a whole stays hidden as one line, not page by page.
    const all = subs.length > 0 && subs.every((x) => "hidden" in x);
    return { href: s.href, ...(section.get(s.href)?.label ? { label: section.get(s.href)!.label } : {}), ...(all ? { hidden: true } : {}), subs: all ? subs.map((x) => ({ ...x, hidden: undefined })) : subs };
  });
  return { v: 2, main: one("main"), setup: one("setup") };
}

/** The menu as this person arranged it (the standard menu when nothing valid is saved). */
export function myMenu(std: Menu, raw: unknown): MyMenu {
  const p = SavedMenuSchema.safeParse(raw), old = p.success ? null : OldMenuSchema.safeParse(raw);
  const saved = p.success ? p.data : old?.success ? carryOver(old.data, std) : undefined;
  return { main: group(std.main, saved?.main), setup: group(std.setup, saved?.setup) };
}

/** What gets saved: only what differs from the standard name, plus the order. */
export function toSaved(m: MyMenu): SavedMenu {
  const one = (s: MySection) => ({
    href: s.href,
    ...(clean(s.label) && clean(s.label) !== s.std ? { label: clean(s.label) } : {}),
    ...(s.hidden ? { hidden: true } : {}),
    // Pinned reports are listed in the menu but aren't part of its layout.
    ...(s.subs.length ? { subs: s.subs.filter((x) => !isPin(x.href)).map((x) => ({ href: x.href, ...(clean(x.label) && clean(x.label) !== x.std ? { label: clean(x.label) } : {}), ...(x.hidden ? { hidden: true } : {}) })) } : {}),
  });
  return { v: 2, main: m.main.map(one), setup: m.setup.map(one) };
}

/** A pinned report's line under Reports (every other line is a fixed page). */
export const isPin = (h: string) => /^\/reports\/(?!cards$)/.test(h);

/** True when the menu is exactly the standard one. */
export function isStandard(m: MyMenu, std: Menu): boolean {
  return JSON.stringify(toSaved(m)) === JSON.stringify(toSaved(myMenu(std, null)));
}

/** The visible menu, in the shape the side menu and phone menu draw: hidden sections and pages left out. */
export function visible(m: MyMenu): Menu {
  const list = (l: MySection[]): Section[] => l.filter((s) => !s.hidden && (!s.subs.length || s.subs.some((x) => !x.hidden))).map((s) => {
    const subs = s.subs.filter((x) => !x.hidden).map((x) => [x.href, x.label] as [string, string]);
    return { href: s.href, label: s.label, icon: s.icon, folder: s.folder, also: s.also, ...(s.subs.length ? { subs } : {}) };
  });
  return { main: list(m.main), setup: list(m.setup) };
}

/** Whether the page you are on belongs to a section. */
export const inSection = (s: Section, on: string) => s.href === on || Boolean(s.subs?.some(([h]) => h === on)) || Boolean(s.also?.includes(on));

/** Which menu page an address belongs to: the most specific of the listed ones it starts with, else itself. */
export function menuPageOf(path: string, hrefs: string[]): string {
  return hrefs.filter((h) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`))).sort((a, b) => b.length - a.length)[0] ?? path;
}

// ---------------------------------------------------------------- which groups are open

/** The groups each browser left open, by section address. The group of the page you're on opens by itself. */
export const OPEN_COOKIE = "sa_open";
export function readOpen(v: string | undefined): string[] {
  if (!v) return [];
  try { return decodeURIComponent(v).split("|").filter((x) => /^\/[a-z0-9/_-]*$/i.test(x)).slice(0, 20); } catch { return []; }
}
