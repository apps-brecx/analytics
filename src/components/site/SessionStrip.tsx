import type { StripEvent } from "@/lib/site/queries";

export const STRIP_STYLE: Record<string, { color: string; label: string; r: number; z: number }> = {
  page_view: { color: "var(--series-1)", label: "Page viewed", r: 3.5, z: 1 },
  click: { color: "var(--text-secondary)", label: "Click", r: 1.6, z: 0 },
  search_submitted: { color: "var(--series-7)", label: "Search", r: 3.5, z: 2 },
  add_to_cart: { color: "var(--series-4)", label: "Added to cart", r: 4.5, z: 3 },
  remove_from_cart: { color: "var(--series-5)", label: "Removed from cart", r: 3.5, z: 2 },
  checkout_started: { color: "var(--series-3)", label: "Started checkout", r: 4.5, z: 3 },
  checkout_completed: { color: "var(--st-good)", label: "Purchased", r: 5.5, z: 5 },
  dead_click: { color: "var(--st-warn)", label: "Dead click", r: 4, z: 4 },
  rage_click: { color: "var(--st-critical)", label: "Rage click", r: 5, z: 6 },
};

/** One session as a line of dots in time order: what happened, and when things went wrong. */
export function SessionStrip({ events, start, end, height = 20 }: { events: StripEvent[]; start: number; end: number; height?: number }) {
  const W = 1000, pad = 8;
  const span = Math.max(1000, end - start);
  const sorted = [...events].sort((a, b) => (STRIP_STYLE[a.type]?.z ?? 0) - (STRIP_STYLE[b.type]?.z ?? 0));
  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} role="img" aria-label="Session timeline">
      <line x1={pad} x2={W - pad} y1={height / 2} y2={height / 2} stroke="var(--border)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      {sorted.map((e, i) => {
        const st = STRIP_STYLE[e.type]; if (!st) return null;
        const x = pad + (Math.max(0, Math.min(span, e.t - start)) / span) * (W - pad * 2);
        return <ellipse key={i} cx={x} cy={height / 2} rx={st.r * 1.6} ry={st.r} fill={st.color} stroke="var(--surface-1)" strokeWidth={e.type === "click" ? 0 : 1} vectorEffect="non-scaling-stroke"><title>{st.label}</title></ellipse>;
      })}
    </svg>
  );
}

export function StripLegend() {
  const keys = ["page_view", "click", "add_to_cart", "checkout_started", "checkout_completed", "dead_click", "rage_click"];
  return (
    <div className="muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      {keys.map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className="inline-block rounded-full" style={{ width: STRIP_STYLE[k].r * 2 + 2, height: STRIP_STYLE[k].r * 2 + 2, background: STRIP_STYLE[k].color }} />{STRIP_STYLE[k].label}</span>)}
    </div>
  );
}
