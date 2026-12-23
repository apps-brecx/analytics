"use client";
import { NavLink as Link } from "./NavLink";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { NavIcon } from "./NavIcon";
import { StarredRows, fromOwnLine, useLit } from "./Stars";
import { AlertCount, Chevron, SubRows, useHere } from "./SideMenu";
import { GROUPS, PHONE_BAR, inSection, type Menu } from "@/lib/side-menu";

/**
 * The phone menu (below 768px, where the side menu is hidden): the always-there pages along the bottom, and
 * "Menu" for the starred pages and every other group.
 */
export function PhoneNav({ menu, on: menuPage, alerts }: { menu: Menu; on: string; alerts: number }) {
  const page = useHere(menu, menuPage);
  const { starred, on } = useLit(page);
  const [open, setOpen] = useState(false);
  const bar = menu.main.filter((s) => PHONE_BAR.includes(s.href));
  const groups = [...menu.main.filter((s) => !bar.includes(s)), ...menu.setup];
  const [shown, setShown] = useState<string[]>(() => groups.filter((s) => inSection(s, on)).map((s) => s.href));
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    document.documentElement.classList.toggle("pn-open", open);
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("keydown", esc); document.documentElement.classList.remove("pn-open"); };
  }, [open]);
  const inTop = bar.some((s) => inSection(s, page));
  return (
    <>
      {open && (
        <div className="pn-sheet md:hidden" role="dialog" aria-modal="true" aria-label="Menu" onClick={() => setOpen(false)}>
          <nav className="pn-panel" onClick={(e) => e.stopPropagation()}>
            <div className="pn-group first">Starred</div>
            <StarredRows lit={starred} rowClass="pn-row" />
            <div className="pn-gap" />
            {groups.map((s) => {
              const is = shown.includes(s.href);
              return (
                <div key={s.href}>
                  <button type="button" className={`pn-row w-full ${inSection(s, on) ? "in" : ""}`} aria-expanded={is} onClick={() => setShown(is ? [] : [s.href])}><NavIcon name={s.icon} /><span className="sb-text">{s.label}</span><Chevron /></button>
                  {is && s.subs && <div className="pn-subs"><SubRows s={s} on={on} rowClass="pn-row" /></div>}
                </div>
              );
            })}
          </nav>
        </div>
      )}
      <nav className="pn md:hidden" aria-label="Pages" style={{ gridTemplateColumns: `repeat(${bar.length + 1}, 1fr)` }}>
        {bar.map((s) => {
          const lit = !open && inSection(s, page);
          return <Link key={s.href} href={s.subs?.[0][0] ?? s.href} onClick={() => fromOwnLine(s.subs?.[0][0] ?? s.href)} className={lit ? "on" : ""} aria-current={lit ? "page" : undefined}><span className="pn-ico"><NavIcon name={s.icon} />{s.href === "/" && <AlertCount n={alerts} />}</span><span className="pn-lab">{s.label}</span></Link>;
        })}
        <button type="button" className={open || !inTop ? "on" : ""} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <span className="pn-ico"><NavIcon name="menu" /></span><span className="pn-lab">Menu</span>
        </button>
      </nav>
    </>
  );
}

/** Sections whose pages already show their own tabs on phones. */
const OWN_TABS = new Set(["/customers", "/site"]);

/** On phones, the pages of the section you're in, as a row of links above the page (unless the page has tabs). */
export function PhoneSubs({ menu, on: menuPage }: { menu: Menu; on: string }) {
  const on = useHere(menu, menuPage);
  const sec = GROUPS.flatMap((g) => menu[g]).find((s) => inSection(s, on));
  if (!sec || OWN_TABS.has(sec.href) || (sec.subs?.length ?? 0) < 2) return null;
  return (
    <div className="pn-chips md:hidden" aria-label={`${sec.label} pages`}>
      {sec.subs!.map(([href, label]) => <Link key={href} href={href} className={href === on ? "on" : ""} aria-current={href === on ? "page" : undefined}>{label}</Link>)}
    </div>
  );
}
