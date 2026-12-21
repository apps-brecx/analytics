"use client";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";

/**
 * A two-handle slider over a fixed list of stops (index 0 .. stops-1). Drag either handle or the track,
 * or use the keyboard (arrows, Page Up/Down, Home/End). Handles can meet but not cross.
 */
export function RangeSlider({ count, lo, hi, onChange, label, valueText, ticks = [] }: {
  count: number; lo: number; hi: number; onChange: (lo: number, hi: number) => void;
  label: string; valueText: (i: number, which: "lo" | "hi") => string; ticks?: { at: number; text: string }[];
}) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef<"lo" | "hi" | null>(null);
  const last = count - 1;
  const pct = (i: number) => (last ? (i / last) * 100 : 0);
  const clamp = (i: number) => Math.max(0, Math.min(last, i));

  const indexAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return clamp(Math.round(((clientX - r.left) / r.width) * last));
  };
  const set = (which: "lo" | "hi", i: number) => {
    if (which === "lo") onChange(Math.min(clamp(i), hi), hi);
    else onChange(lo, Math.max(clamp(i), lo));
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const i = indexAt(e.clientX);
    // Grab the nearer handle; when they sit together, pick by direction from them.
    const which = Math.abs(i - lo) < Math.abs(i - hi) ? "lo" : Math.abs(i - lo) > Math.abs(i - hi) ? "hi" : i < lo ? "lo" : "hi";
    dragging.current = which;
    track.current!.setPointerCapture(e.pointerId);
    (track.current!.querySelector(`[data-h="${which}"]`) as HTMLElement | null)?.focus();
    set(which, i);
    e.preventDefault();
  };
  const move = (e: PointerEvent<HTMLDivElement>) => { if (dragging.current) set(dragging.current, indexAt(e.clientX)); };
  const up = () => { dragging.current = null; };

  const key = (which: "lo" | "hi") => (e: KeyboardEvent) => {
    const cur = which === "lo" ? lo : hi;
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -3, PageUp: 3 }[e.key];
    if (step != null) set(which, cur + step);
    else if (e.key === "Home") set(which, 0);
    else if (e.key === "End") set(which, last);
    else return;
    e.preventDefault();
  };

  const handle = (which: "lo" | "hi") => {
    const i = which === "lo" ? lo : hi;
    return (
      <div data-h={which} role="slider" tabIndex={0} className="ui-slider-thumb" style={{ left: `${pct(i)}%`, zIndex: which === "lo" && lo === last ? 3 : 2 }}
        aria-label={`${label}: ${which === "lo" ? "at least" : "at most"}`} aria-valuemin={0} aria-valuemax={last} aria-valuenow={i}
        aria-valuetext={valueText(i, which)} onKeyDown={key(which)} />
    );
  };

  return (
    <div className="ui-slider">
      <div ref={track} className="ui-slider-track" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="ui-slider-rail" />
        <div className="ui-slider-fill" style={{ left: `${pct(lo)}%`, width: `${pct(hi) - pct(lo)}%` }} />
        {handle("lo")}
        {handle("hi")}
      </div>
      {ticks.length > 0 && (
        <div className="ui-slider-ticks" aria-hidden>
          {ticks.map((t) => <span key={t.at} style={{ left: `${pct(t.at)}%` }}>{t.text}</span>)}
        </div>
      )}
    </div>
  );
}
