"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { NavIcon } from "./NavIcon";
import { SB_COOKIE, SB_DEFAULT, SB_MAX, SB_MIN, SB_MINI } from "./sideMenuState";

type Item = [href: string, label: string, icon: string];
function save(mini: boolean, width: number) {
  document.cookie = `${SB_COOKIE}=${mini ? "mini" : Math.round(width)}; path=/; max-age=31536000; samesite=lax`;
}

/**
 * The side menu. Drag its right edge to resize (184 to 360 px; drag far left to shrink it to icons),
 * double-click the edge to reset, or use the button at the bottom (or Ctrl+\) to switch between full and icons only.
 * The choice is kept in a cookie so the server draws it the same way on the next page.
 */
export function SideMenu({ groups, on, initial }: { groups: [string, Item[]][]; on: string; initial: { mini: boolean; width: number } }) {
  const [mini, setMini] = useState(initial.mini);
  const [width, setWidth] = useState(initial.width);
  const [drag, setDrag] = useState(false);
  const start = useRef<{ x: number; w: number } | null>(null);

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

  const w = mini ? SB_MINI : width;
  return (
    <div className={`sb relative hidden shrink-0 md:block ${mini ? "mini" : ""} ${drag ? "dragging" : ""}`} style={{ width: w }}>
      <nav className="sticky top-0 flex h-screen flex-col overflow-y-auto overflow-x-hidden px-2 pb-3 pt-3" aria-label="Pages">
        <Link href="/" className="sb-logo" title="Syruvia Analytics">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[var(--accent)] text-[12px] font-bold text-white" aria-hidden>S</span>
          <span className="sb-label text-sm font-semibold">Syruvia Analytics</span>
        </Link>
        {groups.map(([group, items]) => (
          <div key={group}>
            <div className="group"><span className="sb-label">{group}</span></div>
            {items.map(([href, label, icon]) => (
              <Link key={href} href={href} title={mini ? label : undefined} className={`item ${on === href ? "on" : ""}`} aria-current={on === href ? "page" : undefined}>
                <NavIcon name={icon} /><span className="sb-label">{label}</span>
              </Link>
            ))}
          </div>
        ))}
        <button type="button" className="item sb-toggle mt-auto" onClick={toggle} title={mini ? "Expand menu (Ctrl+\\)" : "Collapse menu (Ctrl+\\)"} aria-label={mini ? "Expand menu" : "Collapse menu"} aria-expanded={!mini}>
          <NavIcon name="sidebar" /><span className="sb-label">Collapse menu</span>
        </button>
      </nav>
      <div className="sb-resize" role="separator" aria-orientation="vertical" aria-label="Resize menu" title="Drag to resize, double-click to reset"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onDoubleClick={() => { setMini(false); setWidth(SB_DEFAULT); save(false, SB_DEFAULT); }} />
    </div>
  );
}
