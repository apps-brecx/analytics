"use client";
import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { arrangeStars, setStar } from "@/app/actions/menu";
import { hrefToStar, type Star } from "@/lib/stars";
import { NavLink } from "./NavLink";

// The list as last changed in this tab. It wins over the one a page was drawn with, because a page the browser kept
// from before (Back button) still carries the older list. Only set by a click, so never on the server.
let mine: Star[] | null = null;
let problem = "";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const set = (s: Star[] | null, p = "") => { mine = s; problem = p; listeners.forEach((l) => l()); };

const Ctx = createContext<{ stars: Star[]; names: Record<string, string> }>({ stars: [], names: {} });
/** The starred pages for everything inside: the menus and the star beside each page's title. */
export function StarsProvider({ stars, names, children }: { stars: Star[]; names: Record<string, string>; children: React.ReactNode }) {
  return <Ctx.Provider value={{ stars, names }}>{children}</Ctx.Provider>;
}

export function useStars() {
  const base = useContext(Ctx);
  const now = useSyncExternalStore(subscribe, () => mine, () => null);
  const error = useSyncExternalStore(subscribe, () => problem, () => "");
  const stars = now ?? base.stars;
  const toggle = async (href: string, label: string) => {
    const on = !stars.some((s) => s.href === href), star = { href, label: (base.names[href] ?? label).replace(/\s+/g, " ").trim().slice(0, 80) || "Page" };
    set(on ? [...stars, star] : stars.filter((s) => s.href !== href));
    try {
      const r = await setStar(star, on);
      if (r.ok) set(r.stars); else set(stars, r.error);
    } catch { set(stars, "Not saved. Check your connection and try again."); }
  };
  /** Save the list as left in Edit menu. */
  const arrange = async (hrefs: string[]) => {
    const r = await arrangeStars(hrefs);
    if (r.ok) set(r.stars);
    return r;
  };
  return { stars, names: base.names, toggle, arrange, error };
}

// The page last opened from its own line in the menu rather than from Starred. Only set by a click.
let ownLine: string | null = null;
export const fromOwnLine = (href: string | null) => { ownLine = href; listeners.forEach((l) => l()); };

/**
 * A starred page is lit up under Starred only, and its group stays shut, unless the person opened it from its own
 * line. `starred` is the starred address you're on (or null); `on` is the menu page to light up in the groups.
 */
export function useLit(page: string): { starred: string | null; on: string } {
  const path = usePathname() ?? "/", sp = useSearchParams();
  const { stars } = useStars();
  const own = useSyncExternalStore(subscribe, () => ownLine, () => null);
  useEffect(() => { if (ownLine && ownLine !== page) fromOwnLine(null); }, [page]);
  const here = hrefToStar(path, sp);
  const starred = [here, page].find((h) => stars.some((s) => s.href === h)) ?? null;
  return starred && !(own === page && starred === page) ? { starred, on: "" } : { starred: null, on: page };
}

const StarIcon = ({ on, size }: { on: boolean; size: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden>
    <path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />
  </svg>
);

/** The star on a menu line. */
export function StarButton({ href, label }: { href: string; label: string }) {
  const { stars, names, toggle } = useStars();
  const on = stars.some((s) => s.href === href), name = names[href] ?? label;
  return (
    <button type="button" className={`star ${on ? "on" : ""}`} aria-pressed={on} aria-label={on ? `Remove star from ${name}` : `Star ${name}`} title={on ? "Remove from Starred" : "Keep in Starred"} onClick={() => toggle(href, label)}>
      <StarIcon on={on} size={14} />
    </button>
  );
}

/** The star beside a page's title: keeps the page you're on, whatever it is (one product, one order, one report). `name` when it isn't inside the title. */
export function TitleStar({ name }: { name?: string }) {
  const path = usePathname() ?? "/", sp = useSearchParams();
  const { stars, toggle } = useStars();
  const href = hrefToStar(path, sp), on = stars.some((s) => s.href === href);
  return (
    <button type="button" className={`title-star ${on ? "on" : ""}`} aria-pressed={on} aria-label={on ? "Remove star from this page" : "Star this page"} title={on ? "Remove from Starred" : "Keep in Starred, in the menu"}
      onClick={(e) => toggle(href, name ?? e.currentTarget.parentElement?.textContent ?? "")}>
      <StarIcon on={on} size={16} />
    </button>
  );
}

/** The Starred list, in the side menu, its icons-only form and the phone menu. `lit` is the starred page you're on (see useLit). */
export function StarredRows({ lit: here, rename, rowClass }: { lit: string | null; rename?: Record<string, string>; rowClass: string }) {
  const { stars, names, error } = useStars();
  return (
    <>
      {stars.map((s) => {
        const lit = s.href === here;
        const label = rename?.[s.href] ?? names[s.href] ?? s.label;
        return (
          <div key={s.href} className="sb-line">
            <NavLink href={s.href} onClick={() => fromOwnLine(null)} className={`${rowClass} ${lit ? "on" : ""}`} aria-current={lit ? "page" : undefined} title={label}><span className="sb-text">{label}</span></NavLink>
            <StarButton href={s.href} label={label} />
          </div>
        );
      })}
      {!stars.length && <p className="sb-hint">{rowClass === "pn-row" ? "Tap the star beside a page's name to keep it here." : "Hover any page and click its star to keep it here."}</p>}
      {error && <p className="sb-hint" role="alert">{error}</p>}
    </>
  );
}
