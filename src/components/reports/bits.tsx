"use client";
// Small pieces shared by the Reports screens: icons, menus, dialogs, switches, the toast and undo history.
import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Popover } from "@/components/ui/Popover";

let toastT: ReturnType<typeof setTimeout> | undefined;
/** A short message at the bottom of the screen, with a link to where the thing went if there is one. */
export function say(m: string, link?: { text: string; go: () => void }) {
  if (typeof document === "undefined") return;
  let el = document.getElementById("rb-toast");
  if (!el) { el = document.createElement("div"); el.id = "rb-toast"; el.className = "rb-toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
  el.textContent = m; el.classList.add("on"); el.classList.toggle("has-link", !!link);
  if (link) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = link.text; b.onclick = () => { el!.classList.remove("on"); link.go(); };
    el.append(b);
  }
  clearTimeout(toastT); toastT = setTimeout(() => el!.classList.remove("on"), link ? 7000 : 3200);
}

export const Icon = {
  grip: <svg width="10" height="14" viewBox="0 0 10 14" aria-hidden><g fill="currentColor"><circle cx="3" cy="3" r="1.2" /><circle cx="7" cy="3" r="1.2" /><circle cx="3" cy="7" r="1.2" /><circle cx="7" cy="7" r="1.2" /><circle cx="3" cy="11" r="1.2" /><circle cx="7" cy="11" r="1.2" /></g></svg>,
  plus: <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
  x: <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>,
  star: (on: boolean) => <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill={on ? "#f59e0b" : "none"} stroke={on ? "#f59e0b" : "currentColor"} strokeWidth="1.3" strokeLinejoin="round" /></svg>,
  spark: <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden><path d="M8 1.5l1.5 4 4 1.5-4 1.5L8 12.5l-1.5-4-4-1.5 4-1.5zM13 11l.6 1.4L15 13l-1.4.6L13 15l-.6-1.4L11 13l1.4-.6z" fill="currentColor" /></svg>,
  dots: <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><g fill="currentColor"><circle cx="3" cy="7" r="1.3" /><circle cx="7" cy="7" r="1.3" /><circle cx="11" cy="7" r="1.3" /></g></svg>,
  undo: <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 4L2 7l3 3" /><path d="M2 7h7.5a4 4 0 010 8H7" /></svg>,
  redo: <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4l3 3-3 3" /><path d="M14 7H6.5a4 4 0 000 8H9" /></svg>,
};

export function Menu({ label, children, className = "btn", btn, disabled, title }: { label: React.ReactNode; children: (close: () => void) => React.ReactNode; className?: string; btn?: string; disabled?: boolean; title?: string }) {
  const ref = useRef<HTMLButtonElement>(null); const [open, setOpen] = useState(false);
  return (<><button ref={ref} type="button" className={className} disabled={disabled} title={title} aria-label={btn} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
    <Popover open={open} onClose={() => setOpen(false)} anchor={ref} label={btn ?? "Menu"} role="menu" className="ui-menu-pop rb-menu">{children(() => setOpen(false))}</Popover></>);
}
export const Item = ({ onClick, children, danger }: { onClick: () => void; children: React.ReactNode; danger?: boolean }) =>
  <button type="button" role="menuitem" className={`ui-option ${danger ? "rb-danger" : ""}`} onClick={onClick}>{children}</button>;

/** Every report a card can go into, with a new one first. */
export const ReportItems = ({ reports, pick }: { reports: { id: string; name: string }[]; pick: (id: string | null) => void }) => <>
  <Item onClick={() => pick(null)}>{Icon.plus} New report with this card</Item>
  {reports.length > 0 && <div className="rb-sep" />}
  <div className="rb-menu-list">{reports.map((r) => <Item key={r.id} onClick={() => pick(r.id)}>{r.name}</Item>)}</div>
</>;

/** After something was added to a page (?show=its id), bring it into view and light it up once. */
export function useShow(prefix: string) {
  useEffect(() => {
    const u = new URLSearchParams(window.location.search), id = u.get("show");
    if (!id) return;
    u.delete("show");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${u.size ? `?${u}` : ""}`);
    const el = () => document.getElementById(prefix + id);
    const go = () => el()?.scrollIntoView({ block: "center" });
    // Again once the charts above have drawn and pushed it down.
    const t = [setTimeout(() => { go(); el()?.classList.add("just-added"); }, 60), setTimeout(go, 700), setTimeout(() => el()?.classList.remove("just-added"), 3500)];
    return () => t.forEach(clearTimeout);
  }, [prefix]);
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  return createPortal(<div className="rb-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className={`rb-modal card ${wide ? "wide" : ""}`} role="dialog" aria-label={title}>
    <div className="panel-head"><h2 className="section">{title}</h2><button className="ui-icon-btn" aria-label="Close" onClick={onClose}>{Icon.x}</button></div>{children}</div></div>, document.body);
}

export function Toggle({ on, set, label, disabled }: { on: boolean; set: (v: boolean) => void; label: React.ReactNode; disabled?: boolean }) {
  const id = useId();
  return <label className="rb-toggle"><button type="button" role="switch" aria-labelledby={id} aria-checked={on} disabled={disabled} className={`rb-sw ${on ? "on" : ""}`} onClick={() => set(!on)}><i /></button><span id={id}>{label}</span></label>;
}

/** Undo/redo for the builder. */
export function useHistory<T>(init: T) {
  const [h, setH] = useState({ past: [] as T[], now: init, future: [] as T[] });
  return {
    now: h.now,
    set: (v: T) => setH((x) => ({ past: [...x.past, x.now].slice(-60), now: v, future: [] })),
    undo: () => setH((x) => (x.past.length ? { past: x.past.slice(0, -1), now: x.past.at(-1)!, future: [x.now, ...x.future] } : x)),
    redo: () => setH((x) => (x.future.length ? { past: [...x.past, x.now], now: x.future[0], future: x.future.slice(1) } : x)),
    canUndo: h.past.length > 0, canRedo: h.future.length > 0,
  };
}

export const uid = (p = "b") => `${p}${Math.random().toString(36).slice(2, 10)}`;

/** Save a text file (CSV) to the person's computer. */
export function downloadText(name: string, text: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a"); a.href = url; a.download = name.replace(/[\\/:*?"<>|]+/g, "").slice(0, 120) || "report";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Save the chart drawn inside `el` as a PNG picture (white background, 2x sharp). */
export async function downloadPng(el: HTMLElement | null, name: string) {
  const svg = el?.querySelector("svg.recharts-surface") as SVGSVGElement | null;
  if (!svg) { say("This one has no picture to save. Try Download CSV."); return; }
  const box = svg.getBoundingClientRect();
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(box.width)); clone.setAttribute("height", String(box.height));
  // Colours come from CSS variables: write the computed ones in so the picture keeps them.
  const src = svg.querySelectorAll("*"), dst = clone.querySelectorAll("*");
  src.forEach((n, i) => { const cs = getComputedStyle(n as Element); const d = dst[i] as SVGElement; for (const p of ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity", "font-size", "font-family"]) d.style.setProperty(p, cs.getPropertyValue(p)); });
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" }));
  const img = new Image();
  await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(); img.src = url; }).catch(() => null);
  const c = document.createElement("canvas"); c.width = box.width * 2; c.height = box.height * 2;
  const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.scale(2, 2); g.drawImage(img, 0, 0);
  URL.revokeObjectURL(url);
  const a = document.createElement("a"); a.href = c.toDataURL("image/png"); a.download = `${name.replace(/[\\/:*?"<>|]+/g, "").slice(0, 100) || "chart"}.png`;
  document.body.appendChild(a); a.click(); a.remove();
}
