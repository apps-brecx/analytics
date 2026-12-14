"use client";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const NARROW = "(max-width: 639px)";
const subscribe = (cb: () => void) => { const m = window.matchMedia(NARROW); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); };
/** True on phone-width screens, where pop-ups open as a sheet from the bottom. */
export function useNarrow(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(NARROW).matches, () => false);
}

const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

/**
 * The floating panel every dropdown, menu and calendar opens in. It is drawn at the end of the page (so tables and the
 * sticky filter bar cannot clip it), placed under its button, flipped up or shifted left when there is no room, and
 * shown as a bottom sheet on phones. Closes on Escape, on a click outside, and hands focus back to the button.
 */
export function Popover({ open, onClose, anchor, children, label, role = "dialog", id, className = "", trapFocus = true, matchWidth = false, title }: {
  open: boolean; onClose: () => void; anchor: React.RefObject<HTMLElement>; children: React.ReactNode; label: string;
  role?: "dialog" | "listbox" | "menu" | "presentation"; id?: string; className?: string;
  /** Keep Tab inside the panel (calendars, menus). Lists that leave focus on their button turn this off. */
  trapFocus?: boolean;
  /** Make the panel at least as wide as its button. */
  matchWidth?: boolean;
  /** Heading shown on the phone sheet. Defaults to the label. */
  title?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number; minWidth?: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    if (!open || narrow) { setPos(null); return; }
    const place = () => {
      const a = anchor.current, p = panel.current;
      if (!a || !p) return;
      const r = a.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = window.innerHeight, gap = 6, edge = 8;
      const w = Math.max(p.offsetWidth, matchWidth ? r.width : 0), h = p.scrollHeight;
      const below = vh - r.bottom - gap - edge, above = r.top - gap - edge;
      const up = h > below && above > below;
      const maxHeight = Math.max(160, up ? above : below);
      const top = up ? Math.max(edge, r.top - gap - Math.min(h, maxHeight)) : r.bottom + gap;
      const left = Math.max(edge, Math.min(r.left, vw - edge - w));
      setPos((o) => (o && o.top === top && o.left === left && o.maxHeight === maxHeight ? o : { top, left, maxHeight, minWidth: matchWidth ? r.width : undefined }));
    };
    place();
    const ro = new ResizeObserver(place);
    if (panel.current) ro.observe(panel.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, narrow, anchor, matchWidth]);

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close.current(); anchor.current?.focus(); return; }
      if (e.key !== "Tab" || !trapFocus || !panel.current) return;
      const els = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!els.length) return;
      const first = els[0], last = els[els.length - 1], at = document.activeElement;
      if (!panel.current.contains(at)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", down, true); document.removeEventListener("keydown", key, true); };
  }, [open, anchor, trapFocus]);

  // The page behind a phone sheet should not scroll.
  useEffect(() => {
    if (!open || !narrow) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [open, narrow]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <>
      {narrow && <div className="ui-scrim" aria-hidden />}
      <div ref={panel} id={id} role={role} aria-label={label} aria-modal={role === "dialog" && narrow ? true : undefined}
        className={`ui-pop ${narrow ? "ui-sheet" : ""} ${className}`}
        style={narrow ? undefined : { top: pos?.top ?? 0, left: pos?.left ?? 0, maxHeight: pos?.maxHeight, minWidth: pos?.minWidth, opacity: pos ? undefined : 0, pointerEvents: pos ? undefined : "none" }}>
        {narrow && (
          <div className="ui-sheet-head">
            <span>{title ?? label}</span>
            <button type="button" className="ui-icon-btn" aria-label="Close" onClick={() => { onClose(); anchor.current?.focus(); }}><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg></button>
          </div>
        )}
        {children}
      </div>
    </>,
    document.body,
  );
}

export function Chevron({ open = false }: { open?: boolean }) {
  return <svg className={`ui-chevron ${open ? "open" : ""}`} width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
