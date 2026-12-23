"use client";
// Pick mode: whatever is under the pointer (a card, a chart, a table, one
// table row, a section) gets an outline, and a click adds it to the question.
// Clicking something already picked takes it back out. Nothing on the page
// reacts to clicks while this is on; Esc or Done ends it.
import { useEffect, useState } from "react";
import { describe, MAX_PICKS, targetAt, type Pick, type Target } from "./pick";

type Box = { top: number; left: number; width: number; height: number };
const NAMES: Record<Target["kind"], string> = { card: "Card", chart: "Chart", table: "Table", row: "Row", section: "Section" };
const boxOf = (el: HTMLElement): Box => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, width: r.width, height: r.height }; };

export type Picked = { id: string; el: HTMLElement };

export function PickMode({ picked, count, onPick, onUnpick, onDone, bar = true }: {
  picked: Picked[];
  count: number;
  onPick: (p: Pick, el: HTMLElement) => void;
  onUnpick: (id: string) => void;
  onDone: () => void;
  /** Show the floating bar with Done; off when the panel beside the page already shows it. */
  bar?: boolean;
}) {
  const [hover, setHover] = useState<Target | null>(null);
  const [, redraw] = useState(0);

  useEffect(() => {
    let frame = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setHover(targetAt(e.target)));
    };
    const reflow = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { setHover(null); redraw((n) => n + 1); }); };
    // Capture phase, so links, buttons and sortable headers under the pointer don't fire.
    const click = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest("[data-ask-ui]")) return;
      e.preventDefault(); e.stopPropagation();
      const t = targetAt(e.target);
      if (!t) return;
      const already = picked.find((p) => p.el === t.el);
      if (already) onUnpick(already.id);
      else if (count < MAX_PICKS) onPick(describe(t), t.el);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onDone(); } };
    document.addEventListener("pointermove", move);
    document.addEventListener("click", click, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", reflow, true);
    window.addEventListener("resize", reflow);
    document.documentElement.classList.add("ask-picking");
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("click", click, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", reflow, true);
      window.removeEventListener("resize", reflow);
      document.documentElement.classList.remove("ask-picking");
    };
  }, [picked, count, onPick, onUnpick, onDone]);

  const hoverPicked = hover && picked.some((p) => p.el === hover.el);
  const full = count >= MAX_PICKS, tap = window.matchMedia("(max-width: 767px)").matches ? "Tap" : "Click";
  return (
    <>
      {picked.filter((p) => p.el.isConnected).map((p) => <Outline key={p.id} box={boxOf(p.el)} solid />)}
      {hover && !(full && !hoverPicked) && <Outline box={boxOf(hover.el)} label={hoverPicked ? `${tap} to remove` : NAMES[hover.kind]} />}
      {bar && <div data-ask-ui role="status" className="fixed bottom-4 left-1/2 z-[70] flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-1)] py-1.5 pl-4 pr-1.5 text-sm shadow-lg">
        <span>{full ? `${count} picked, the most for one question.` : count ? `${count} picked. ${tap} more, or finish.` : `${tap} any card, chart, table or row`}</span>
        <button type="button" onClick={onDone} className="btn btn-primary">{count ? "Done" : "Cancel"}</button>
      </div>}
    </>
  );
}

function Outline({ box, label, solid }: { box: Box; label?: string; solid?: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none fixed z-[60] rounded-[10px] ring-2 ring-[var(--accent)]"
      style={{ top: box.top - 3, left: box.left - 3, width: box.width + 6, height: box.height + 6, background: `color-mix(in srgb, var(--accent) ${solid ? 12 : 6}%, transparent)` }}>
      {label && <span className="absolute -top-2.5 left-2 rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs font-medium leading-none text-white">{label}</span>}
    </div>
  );
}
