"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Box = { top: number; left: number; right: number; bottom: number };

/**
 * The small explanation card. It is drawn at the end of the page so nothing can clip it, placed next to `at`
 * (under it, or beside it for lists), and kept inside the window.
 */
export function TipCard({ at, side = "bottom", children, id, className = "" }: { at: Box; side?: "bottom" | "right"; children: React.ReactNode; id?: string; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const c = el.current;
    if (!c) return;
    const w = c.offsetWidth, h = c.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight, gap = 8, edge = 8;
    let top: number, left: number;
    if (side === "right") {
      left = at.right + gap + w <= vw - edge ? at.right + gap : at.left - gap - w;   // no room on the right: go left
      top = at.top;
    } else {
      left = at.left + (at.right - at.left) / 2 - w / 2;
      top = at.bottom + gap + h <= vh - edge ? at.bottom + gap : at.top - gap - h;    // no room below: go above
    }
    setPos({ top: Math.max(edge, Math.min(top, vh - edge - h)), left: Math.max(edge, Math.min(left, vw - edge - w)) });
  }, [at.top, at.left, at.right, at.bottom, side, children]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={el} id={id} role="tooltip" className={`ui-tip ${className}`} style={pos ? pos : { top: 0, left: 0, visibility: "hidden" }}>{children}</div>,
    document.body,
  );
}

/** Wrap anything to give it an explanation on hover or keyboard focus. */
export function Tip({ text, children, className = "" }: { text: React.ReactNode; children: React.ReactNode; className?: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<Box | null>(null);
  const show = () => { const r = host.current?.getBoundingClientRect(); if (r) setAt({ top: r.top, left: r.left, right: r.right, bottom: r.bottom }); };
  const hide = () => setAt(null);
  return (
    <span ref={host} className={`ui-tip-host ${className}`} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      {children}
      {at && <TipCard at={at}>{text}</TipCard>}
    </span>
  );
}
