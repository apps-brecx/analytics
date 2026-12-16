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

/** Read the cookie copy; anything unreadable is the standard menu. */
export function parseMenuCookie(v: string | undefined): unknown {
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

/** Same shape as Shell's NavSection, kept here so this file has no server imports. */
export type Section = { href: string; label: string; icon: string; subs?: [href: string, label: string][]; phoneMore?: boolean };
/** A section as one person arranged it: hidden flags travel with it so the editor can show and undo them. */
export type MySub = { href: string; label: string; hidden: boolean; std: string };
export type MySection = { href: string; label: string; icon: string; hidden: boolean; std: string; phoneMore?: boolean; subs: MySub[] };
export type MyMenu = { main: MySection[]; setup: MySection[] };

const href = z.string().regex(/^\/[a-z0-9/_-]*$/i).max(80);
const label = z.string().max(MAX_LABEL).optional();
const SubSaved = z.object({ href, label, hidden: z.boolean().optional() });
const SectionSaved = z.object({ href, label, hidden: z.boolean().optional(), subs: z.array(SubSaved).max(30).optional() });
export const SavedMenuSchema = z.object({ v: z.literal(1), main: z.array(SectionSaved).max(30), setup: z.array(SectionSaved).max(30) });
export type SavedMenu = z.infer<typeof SavedMenuSchema>;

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
    href: sec.href, icon: sec.icon, std: sec.label, phoneMore: sec.phoneMore,
    label: clean(s?.label) || sec.label, hidden: Boolean(s?.hidden),
    subs: arrange((sec.subs ?? []).map(([h, l]) => ({ href: h, label: l })), s?.subs).map(([sub, ss]) => ({
      href: sub.href, std: sub.label, label: clean(ss?.label) || sub.label, hidden: Boolean(ss?.hidden),
    })),
  }));
}

/** The menu as this person arranged it (the standard menu when nothing valid is saved). */
export function myMenu(main: Section[], setup: Section[], raw: unknown): MyMenu {
  const p = SavedMenuSchema.safeParse(raw);
  const saved = p.success ? p.data : undefined;
  return { main: group(main, saved?.main), setup: group(setup, saved?.setup) };
}

/** What gets saved: only what differs from the standard name, plus the order. */
export function toSaved(m: MyMenu): SavedMenu {
  const one = (s: MySection) => ({
    href: s.href,
    ...(clean(s.label) && clean(s.label) !== s.std ? { label: clean(s.label) } : {}),
    ...(s.hidden ? { hidden: true } : {}),
    ...(s.subs.length ? { subs: s.subs.map((x) => ({ href: x.href, ...(clean(x.label) && clean(x.label) !== x.std ? { label: clean(x.label) } : {}), ...(x.hidden ? { hidden: true } : {}) })) } : {}),
  });
  return { v: 1, main: m.main.map(one), setup: m.setup.map(one) };
}

/** True when the menu is exactly the standard one. */
export function isStandard(m: MyMenu, main: Section[], setup: Section[]): boolean {
  return JSON.stringify(toSaved(m)) === JSON.stringify(toSaved(myMenu(main, setup, null)));
}

/** The visible menu, in the shape the side menu and phone menu draw: hidden sections and pages left out. */
export function visible(list: MySection[]): Section[] {
  return list.filter((s) => !s.hidden).map((s) => {
    const subs = s.subs.filter((x) => !x.hidden).map((x) => [x.href, x.label] as [string, string]);
    return { href: s.href, label: s.label, icon: s.icon, phoneMore: s.phoneMore, ...(s.subs.length ? { subs } : {}) };
  });
}
