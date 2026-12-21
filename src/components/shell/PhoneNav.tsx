"use client";
import { NavLink as Link } from "./NavLink";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { NavIcon } from "./NavIcon";
import type { NavSection } from "../Shell";

const inside = (sec: NavSection, on: string) => sec.href === on || Boolean(sec.subs?.some(([h]) => h === on));

/**
 * The phone menu (below 768px, where the side menu is hidden): the five main sections along the bottom, and
 * "More" for every page, Setup included.
 */
export function PhoneNav({ main, setup, on }: { main: NavSection[]; setup: NavSection[]; on: string }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    document.documentElement.classList.toggle("pn-open", open);
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("keydown", esc); document.documentElement.classList.remove("pn-open"); };
  }, [open]);
  const inSetup = [...setup, ...main.filter((s) => s.phoneMore)].some((s) => inside(s, on));
  return (
    <>
      {open && (
        <div className="pn-sheet md:hidden" role="dialog" aria-modal="true" aria-label="All pages" onClick={() => setOpen(false)}>
          <nav className="pn-panel" onClick={(e) => e.stopPropagation()}>
            {[...main, ...setup].map((sec, i) => (
              <div key={sec.href}>
                {i === main.length && <div className="pn-group">Setup</div>}
                <Link href={sec.href} className={`pn-row ${inside(sec, on) ? "on" : ""}`}><NavIcon name={sec.icon} />{sec.label}</Link>
                {(sec.subs?.length ?? 0) > 1 && (
                  <div className="pn-subs">
                    {sec.subs!.map(([href, label]) => <Link key={href} href={href} className={href === on ? "on" : ""}>{label}</Link>)}
                  </div>
                )}
              </div>
            ))}
          </nav>
        </div>
      )}
      <nav className="pn md:hidden" aria-label="Pages">
        {main.filter((sec) => !sec.phoneMore).map((sec) => (
          <Link key={sec.href} href={sec.href} className={inside(sec, on) ? "on" : ""} aria-current={inside(sec, on) ? "page" : undefined}>
            <NavIcon name={sec.icon} /><span>{sec.label}</span>
          </Link>
        ))}
        <button type="button" className={open || inSetup ? "on" : ""} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          <span>More</span>
        </button>
      </nav>
    </>
  );
}

/** Sections whose pages already show their own tabs. */
const OWN_TABS = new Set(["/customers", "/site"]);

/** On phones, the pages of the section you're in, as a row of links above the page (unless the page has tabs). */
export function PhoneSubs({ main, setup, on }: { main: NavSection[]; setup: NavSection[]; on: string }) {
  const sec = [...main, ...setup].find((s) => inside(s, on));
  if (!sec || OWN_TABS.has(sec.href) || (sec.subs?.length ?? 0) < 2) return null;
  return (
    <div className="pn-chips md:hidden" aria-label={`${sec.label} pages`}>
      {sec.subs!.map(([href, label]) => <Link key={href} href={href} className={href === on ? "on" : ""} aria-current={href === on ? "page" : undefined}>{label}</Link>)}
    </div>
  );
}
