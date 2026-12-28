"use client";
import { NavLink as Link } from "./NavLink";
import PlainLink from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { signOut } from "@/app/actions/users";
import { NavIcon } from "./NavIcon";
import { StarredRows, TitleStar, fromOwnLine, useLit, useStars } from "./Stars";
import { AlertCount, useHere } from "./SideMenu";
import { InstallRow } from "./InstallApp";
import { initials } from "./UserMenu";
import { GROUPS, PHONE_BAR, inSection, menuPageOf, type Menu } from "@/lib/side-menu";

type Me = { name: string; email: string } | null;

/**
 * The phone's bottom bar (below 768px, where the side menu is hidden): a floating bar with Home, Live now, Website and Menu
 * (which slides up every page at once, one tap each), and the round Ask button beside it. `me` is left out while a page is loading.
 */
export function PhoneNav({ menu, on: menuPage, alerts = 0, me }: { menu: Menu; on: string; alerts?: number; me?: Me }) {
  const page = useHere(menu, menuPage);
  const { starred } = useLit(page);
  const [open, setOpen] = useState(false);
  const sheet = useRef<HTMLElement>(null);
  const bar = menu.main.filter((s) => PHONE_BAR.includes(s.href));
  const alone = [...menu.main, ...menu.setup].filter((s) => !s.subs?.length && !bar.includes(s));
  const groups = [...menu.main, ...menu.setup].filter((s) => s.subs?.length);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    document.documentElement.classList.toggle("pn-open", open);
    if (!open) return;
    sheet.current?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("keydown", esc); document.documentElement.classList.remove("pn-open"); };
  }, [open]);
  const inTop = bar.some((s) => inSection(s, page));
  const tile = (href: string, label: string) => (
    <Link key={href} href={href} onClick={() => { fromOwnLine(href); setOpen(false); }} className={`pm-tile ${href === page ? "on" : ""}`} aria-current={href === page ? "page" : undefined}>{label}</Link>
  );
  const items = bar.map((s) => {
    const lit = !open && inSection(s, page), href = s.subs?.[0][0] ?? s.href;
    return <Link key={s.href} href={href} onClick={() => fromOwnLine(href)} className={lit ? "on" : ""} aria-current={lit ? "page" : undefined}><span className="pn-ico"><BarIcon name={s.icon} />{s.href === "/" && <AlertCount n={alerts} />}</span><span className="pn-lab">{s.label}</span></Link>;
  });
  items.push(
    <button key="menu" type="button" className={open || !inTop ? "on" : ""} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
      <span className="pn-ico"><BarIcon name="menu" /></span><span className="pn-lab">Menu</span>
    </button>,
  );
  items.push(
    <button key="ask" type="button" className="pn-ask" data-ask-ui aria-label="Ask a question" onClick={() => { setOpen(false); window.dispatchEvent(new Event("ask:open")); }}>
      <span className="pn-ico"><BarIcon name="ask" /></span><span className="pn-lab">Ask</span>
    </button>,
  );
  return (
    <>
      {open && (
        <div className="pn-sheet md:hidden" role="dialog" aria-modal="true" aria-label="Menu" onClick={() => setOpen(false)}>
          <nav ref={sheet} tabIndex={-1} className="pn-panel" onClick={(e) => e.stopPropagation()}>
            <div className="pm-grab" aria-hidden />
            <InstallRow />
            <h2 className="pm-head"><NavIcon name="star" />Starred</h2>
            <div className="pm-stars"><StarredRows lit={starred} rowClass="pn-row" /></div>
            {alone.length > 0 && <div className="pm-tiles pm-alone">{alone.map((s) => tile(s.href, s.label))}</div>}
            {groups.map((s) => (
              <section key={s.href}>
                <h2 className="pm-head"><NavIcon name={s.icon} />{s.label}</h2>
                <div className="pm-tiles">{s.subs!.map(([href, label]) => tile(href, label))}</div>
              </section>
            ))}
            {me !== undefined && (
              <div className="pm-me">
                {me ? <>
                  <span className="pm-face" aria-hidden>{initials(me.name)}</span>
                  <span className="min-w-0 flex-1"><b className="truncate">{me.name}</b><small className="truncate">{me.email}</small></span>
                  <form action={signOut}><button type="submit" className="btn">Sign out</button></form>
                </> : <>
                  <span className="min-w-0 flex-1"><b>Not signed in</b><small>Sign in to keep your own dates and Home</small></span>
                  <PlainLink href={`/signin?next=${encodeURIComponent(path ?? "/")}`} className="btn">Sign in</PlainLink>
                </>}
              </div>
            )}
          </nav>
        </div>
      )}
      <nav className="pn md:hidden" aria-label="Pages" style={{ gridTemplateColumns: `repeat(${items.length - 1}, minmax(0, 1fr)) calc(var(--pn-h) + 8px)` }}>{items}</nav>
    </>
  );
}

/** The bottom bar's own icons: bigger than the side menu's, and filled in on the page you're on. */
const BAR_ICONS: Record<string, React.ReactNode> = {
  home: <><path className="pn-fill" d="M4 10.6 12 4l8 6.6V18a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 18z" /><path className="pn-cut" d="M9.8 20v-5a1 1 0 0 1 1-1h2.4a1 1 0 0 1 1 1v5" /></>,
  live: <><circle className="pn-dot" cx="12" cy="12" r="2.4" /><path d="M8.1 8.1a5.5 5.5 0 0 0 0 7.8M15.9 8.1a5.5 5.5 0 0 1 0 7.8M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6" /></>,
  ask: <><path className="pn-fill" d="M12 4c4.8 0 8.6 3.2 8.6 7.2s-3.8 7.2-8.6 7.2c-.8 0-1.6-.1-2.4-.3L5.2 20.2l.7-3.8c-1.6-1.3-2.5-3.1-2.5-5.2C3.4 7.2 7.2 4 12 4z" /><path className="pn-cut" d="M8.6 11.2h.01M12 11.2h.01M15.4 11.2h.01" strokeWidth="2.2" /></>,
  website: <><rect className="pn-fill" x="3.5" y="4.5" width="17" height="15" rx="3" /><path className="pn-cut" d="M3.5 9.5h17" /></>,
  menu: <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />,
};
function BarIcon({ name }: { name: string }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{BAR_ICONS[name]}</svg>;
}

/** Names that don't fit beside the top bar's buttons on a phone. */
const SHORT: Record<string, string> = { "/marketing": "Channels" };

/** On phones, the name of the page you're on, at the left of the top bar, with its star. One order or product shows its group's name. */
export function PhoneTitle({ on }: { on: string }) {
  const { names } = useStars();
  const path = usePathname() ?? "/";
  const own = names[path];
  const group = menuPageOf(path, Object.keys(names)); // one order, product, recording...: the page it is listed on
  // A record page draws its own title; everywhere else this is the page's heading for screen readers.
  const [head, setHead] = useState(false);
  useEffect(() => { const t = setTimeout(() => setHead(![...document.querySelectorAll("h1")].some((h) => h.checkVisibility())), 300); return () => clearTimeout(t); }, [path]);
  return <div className="hdr-title md:hidden"><span className="truncate" role={head ? "heading" : undefined} aria-level={head ? 1 : undefined}>{SHORT[path] ?? own ?? SHORT[group] ?? names[group] ?? (path.startsWith("/ads/") ? "Ads" : names[on]) ?? "Syruvia"}</span>{own && path !== "/search" && <TitleStar name={own} />}</div>;
}

/** On phones, the pages of the group you're in, as a row of tabs under the top bar. Left out on one order, product or customer, which has its own way back. */
export function PhoneSubs({ menu, on: menuPage }: { menu: Menu; on: string }) {
  const { names } = useStars();
  const path = usePathname() ?? "/";
  const on = useHere(menu, menuPage);
  const row = useRef<HTMLElement>(null);
  const sec = GROUPS.flatMap((g) => menu[g]).find((s) => inSection(s, on));
  const shown = Boolean(sec && (sec.subs?.length ?? 0) > 1 && (names[path] || on === path));
  // The tab you're on is always in view, however far along the row it is.
  useEffect(() => {
    const r = row.current, t = r?.querySelector<HTMLElement>(".on");
    if (r && t) r.scrollLeft = t.offsetLeft - (r.clientWidth - t.offsetWidth) / 2;
  }, [on, shown]);
  if (!shown) return null;
  return (
    <nav ref={row} className="pn-tabs md:hidden" aria-label={`${sec!.label} pages`}>
      {sec!.subs!.map(([href, label]) => <Link key={href} href={href} className={href === on ? "on" : ""} aria-current={href === on ? "page" : undefined}>{label}</Link>)}
    </nav>
  );
}
