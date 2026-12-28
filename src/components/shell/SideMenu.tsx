"use client";
import { NavLink as Link } from "./NavLink";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { NavIcon } from "./NavIcon";
import { MenuEditor } from "./MenuEditor";
import { StarButton, StarredRows, fromOwnLine, useLit } from "./Stars";
import { useOpenGroups } from "./openGroups";
import { GROUPS, inSection, type Menu, type MyMenu, type Section } from "@/lib/side-menu";
import { SB_COOKIE, SB_DEFAULT, SB_MAX, SB_MIN, SB_MINI } from "./sideMenuState";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
function save(mini: boolean, width: number) {
  document.cookie = `${SB_COOKIE}=${mini ? "mini" : Math.round(width)}; path=/; max-age=31536000; samesite=lax`;
}
/** How far the menu was scrolled, kept while going from page to page in this tab. */
let scrolled = 0;

/** The page to light up: a pinned report you're on, else the menu page the address belongs to. */
export function useHere(menu: Menu, on: string) {
  const path = usePathname();
  return GROUPS.some((g) => menu[g].some((s) => s.subs?.some(([h]) => h === path))) ? path! : on;
}

/** Red number of new alerts on Home. */
export const AlertCount = ({ n }: { n: number }) => (n > 0 ? <span className="sb-count" title={`${n} new ${n === 1 ? "alert" : "alerts"} since you last opened Home`}>{n > 99 ? "99+" : n}<span className="sr-only"> new alerts</span></span> : null);
export const Chevron = () => <svg className="sb-chev" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 3.5L10.5 8 6 12.5" /></svg>;

/**
 * The side menu: starred pages first, then every page in one list, Settings at the bottom. Website and Reports open
 * their page and their arrow opens the pages under them; the names of the other groups only open and close. One group
 * is open at a time. Any page can be starred; a starred page is lit up under Starred and leaves its group shut. Drag its right edge to resize (184 to 360 px; drag
 * far left to shrink it to icons), double-click the edge to reset, or use the button at the bottom (or Ctrl+\) to
 * switch between full and icons only. Size and open groups are kept in cookies so the server draws the menu the same
 * way on the next page.
 */
export function SideMenu({ menu, on: menuPage, initial, open: startOpen, alerts = 0, mine }: { menu: Menu; on: string; initial: { mini: boolean; width: number }; open: string[]; alerts?: number; /** This person's menu for the editor; left out while a page is loading. */ mine?: MyMenu }) {
  const { starred, on } = useLit(useHere(menu, menuPage));
  const [mini, setMini] = useState(initial.mini);
  const [editing, setEditing] = useState(false);
  const [width, setWidth] = useState(initial.width);
  const [drag, setDrag] = useState(false);
  const start = useRef<{ x: number; w: number } | null>(null);
  const nav = useRef<HTMLElement>(null);
  const { open, toggle: toggleGroup } = useOpenGroups(GROUPS.flatMap((g) => menu[g]), on, startOpen);
  useIsoLayoutEffect(() => { if (nav.current) nav.current.scrollTop = scrolled; }, []);

  const toggle = useCallback(() => setMini((m) => { save(!m, width); return !m; }), [width]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === "\\") { e.preventDefault(); toggle(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: mini ? SB_MINI : width };
    setDrag(true);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const w = start.current.w + e.clientX - start.current.x;
    if (w < SB_MIN - 60) { setMini(true); return; }
    setMini(false);
    setWidth(Math.min(SB_MAX, Math.max(SB_MIN, w)));
  };
  const onUp = () => { if (!start.current) return; start.current = null; setDrag(false); save(mini, width); };

  // The editor needs room for names and buttons: open the menu up to at least 280px while editing.
  const w = editing ? Math.max(width, 280) : mini ? SB_MINI : width;
  const rail = mini && !editing;
  // Names this person gave to pages, for the starred list.
  const rename = Object.fromEntries((mine ? GROUPS.flatMap((g) => mine[g].flatMap((s) => (s.subs.length ? s.subs : [s]))) : []).filter((x) => x.label !== x.std).map((x) => [x.href, x.label]));
  const list = (l: Section[]) => l.map((s) => <Line key={s.href} s={s} on={on} open={open.includes(s.href)} toggle={() => toggleGroup(s.href)} alerts={s.href === "/" ? alerts : 0} />);

  return (
    <div className={`sb relative hidden shrink-0 md:block ${rail ? "mini" : ""} ${drag ? "dragging" : ""} ${editing ? "editing" : ""}`} style={{ width: w }}>
      <nav ref={nav} onScroll={(e) => { scrolled = e.currentTarget.scrollTop; }} className="sticky top-0 flex h-screen flex-col overflow-y-auto overflow-x-hidden px-2 pb-3 pt-3" aria-label="Pages">
        <Link href="/" className="sb-logo" title="Syruvia Analytics">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[var(--accent-fill)] text-xs font-bold text-white" aria-hidden>S</span>
          <span className="sb-label text-sm font-semibold">Syruvia Analytics</span>
        </Link>
        {editing && mine ? <MenuEditor start={mine} onClose={() => setEditing(false)} /> : rail ? <Rail menu={menu} on={on} starred={starred} alerts={alerts} rename={rename} /> : (
          <>
            <div className="group">Starred</div>
            <div className="sb-starred"><StarredRows lit={starred} rename={rename} rowClass="sub" /></div>
            {list(menu.main)}
            <div className="sb-foot">{list(menu.setup)}</div>
          </>
        )}
        {!editing && <button type="button" className="item sb-edit" disabled={!mine} onClick={() => setEditing(true)} title="Reorder, rename or hide pages in your menu" aria-label="Edit menu">
          <NavIcon name="edit" /><span className="sb-label">Edit menu</span>
        </button>}
        {!editing && <button type="button" className="item sb-toggle" onClick={toggle} title={mini ? "Expand menu (Ctrl+\\)" : "Collapse menu (Ctrl+\\)"} aria-label={mini ? "Expand menu" : "Collapse menu"} aria-expanded={!mini}>
          <NavIcon name="sidebar" /><span className="sb-label">Collapse menu</span>
        </button>}
      </nav>
      <div className="sb-resize" role="separator" aria-orientation="vertical" aria-label="Resize menu" title="Drag to resize, double-click to reset"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onDoubleClick={() => { setMini(false); setWidth(SB_DEFAULT); save(false, SB_DEFAULT); }} />
    </div>
  );
}

/** The pages under a section, each with its star. */
export function SubRows({ s, on, rowClass }: { s: Section; on: string; rowClass: string }) {
  return (
    <>
      {s.subs!.map(([href, label]) => (
        <div key={href} className="sb-line">
          <Link href={href} onClick={() => fromOwnLine(href)} className={`${rowClass} ${href === on ? "on" : ""}`} aria-current={href === on ? "page" : undefined}><span className="sb-text">{label}</span></Link>
          <StarButton href={href} label={label} />
        </div>
      ))}
    </>
  );
}

/** One line of the full menu, with its pages underneath when it is open. */
function Line({ s, on, open, toggle, alerts }: { s: Section; on: string; open: boolean; toggle: () => void; alerts: number }) {
  const here = inSection(s, on);
  if (!s.subs) return (
    <div className="sb-line">
      <Link href={s.href} onClick={() => fromOwnLine(s.href)} className={`item ${here ? "on" : ""}`} aria-current={here ? "page" : undefined}><NavIcon name={s.icon} /><span className="sb-label">{s.label}</span><AlertCount n={alerts} /></Link>
      <StarButton href={s.href} label={s.label} />
    </div>
  );
  const cls = `item ${here ? (open ? "in" : "on") : ""}`;
  return (
    <div>
      {s.folder ? (
        <button type="button" className={cls} aria-expanded={open} onClick={toggle}><NavIcon name={s.icon} /><span className="sb-label">{s.label}</span><Chevron /></button>
      ) : (
        <div className="sb-line">
          <Link href={s.subs[0][0]} onClick={() => fromOwnLine(s.subs![0][0])} className={cls} aria-current={here && !open ? "page" : undefined}><NavIcon name={s.icon} /><span className="sb-label">{s.label}</span></Link>
          <button type="button" className="sb-arrow" aria-expanded={open} aria-label={`${open ? "Close" : "Open"} the pages under ${s.label}`} onClick={toggle}><Chevron /></button>
        </div>
      )}
      {open && <div className="sb-subs"><SubRows s={s} on={on} rowClass="sub" /></div>}
    </div>
  );
}

/** The icons-only menu: pointing at (or clicking) an icon opens its pages beside it. */
function Rail({ menu, on, starred, alerts, rename }: { menu: Menu; on: string; starred: string | null; alerts: number; rename: Record<string, string> }) {
  const [fly, setFly] = useState<{ id: string; top?: number; bottom?: number } | null>(null);
  const shut = useRef<ReturnType<typeof setTimeout>>();
  const box = useRef<HTMLDivElement>(null);
  const path = usePathname();
  useEffect(() => setFly(null), [path]);
  useEffect(() => () => clearTimeout(shut.current), []);
  useEffect(() => {
    if (!fly) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setFly(null); };
    window.addEventListener("keydown", away); window.addEventListener("pointerdown", away);
    return () => { window.removeEventListener("keydown", away); window.removeEventListener("pointerdown", away); };
  }, [fly]);
  const show = (id: string, el: HTMLElement) => {
    clearTimeout(shut.current);
    const r = el.getBoundingClientRect();
    // Icons in the lower half open upwards, so the last page is never below the window.
    setFly(r.top > window.innerHeight / 2 ? { id, bottom: window.innerHeight - r.bottom } : { id, top: r.top });
  };
  const hide = () => { clearTimeout(shut.current); shut.current = setTimeout(() => setFly(null), 160); };
  const item = (id: string, label: string, icon: string, lit: boolean, href: string | null, rows: React.ReactNode, n = 0) => (
    <div key={id} className="sb-rail" onMouseEnter={(e) => show(id, e.currentTarget)} onMouseLeave={hide}>
      {href ? <Link href={href} onClick={() => fromOwnLine(href)} className={`item ${lit ? "on" : ""}`} aria-label={label} aria-current={lit ? "page" : undefined} onFocus={(e) => show(id, e.currentTarget)}><NavIcon name={icon} /><AlertCount n={n} /></Link>
        : <button type="button" className={`item ${lit ? "on" : ""}`} aria-label={label} aria-expanded={fly?.id === id} onClick={(e) => show(id, e.currentTarget)}><NavIcon name={icon} /></button>}
      {fly?.id === id && <div className="sb-fly" style={{ top: fly.top, bottom: fly.bottom }}><div className="sb-fly-head">{label}</div>{rows}</div>}
    </div>
  );
  const sec = (s: Section) => item(s.href, s.label, s.icon, inSection(s, on), s.folder ? null : s.subs?.[0][0] ?? s.href, s.subs ? <SubRows s={s} on={on} rowClass="sub" /> : null, s.href === "/" ? alerts : 0);
  return (
    <div ref={box} className="contents">
      {item("starred", "Starred", "star", starred !== null, null, <StarredRows lit={starred} rename={rename} rowClass="sub" />)}
      {menu.main.map(sec)}
      <div className="sb-foot">{menu.setup.map(sec)}</div>
    </div>
  );
}
