// Starred pages: each person's own list at the side menu's "Starred", kept in the Setting table under
// "stars:<viewer id>". Any page can be starred, one product or one report too. No server imports: the star buttons in
// the browser use this file as well.
import { z } from "zod";

export const starsKey = (viewer: string) => `stars:${viewer}`;
/** A copy in the browser for the menu drawn while a page loads: menu pages only, so no customer or order names in a cookie. */
export const STARS_COOKIE = "sa_stars";
export const MAX_STARS = 40;

/** A page of this dashboard, never another site: one leading slash, no spaces or control characters. */
const starHref = z.string().max(400).regex(/^\/(?![/\\])[^\s\\<>"]*$/);
export const StarSchema = z.object({ href: starHref, label: z.string().trim().min(1).max(80) });
export type Star = z.infer<typeof StarSchema>;

/** The saved list; entries that can't be read are left out. */
export function readStars(raw: unknown): Star[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((x) => { const p = StarSchema.safeParse(x); return p.success && !seen.has(p.data.href) && seen.add(p.data.href) ? [p.data] : []; }).slice(0, MAX_STARS);
}

/** The list in the order asked for, without the pages left out; null when the order can't be read. */
export function arranged(stars: Star[], hrefs: unknown): Star[] | null {
  const p = z.array(z.string().max(400)).max(MAX_STARS).safeParse(hrefs);
  return p.success ? [...new Set(p.data)].flatMap((h) => stars.find((s) => s.href === h) ?? []) : null;
}

/** Pages where part of the address says which thing is shown; the rest of the address (dates, filters) isn't starred. */
const WHICH: [RegExp, string[]][] = [[/^\/site\/pages\/./, ["path"]], [/^\/site\/heatmaps$/, ["page"]], [/^\/journeys$/, ["order", "visitor"]]];

/** What starring the page you're on saves. */
export function hrefToStar(path: string, sp: { get(k: string): string | null }): string {
  const p = new URLSearchParams();
  for (const [re, keys] of WHICH) if (re.test(path)) for (const k of keys) { const v = sp.get(k); if (v) p.set(k, v); }
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}
