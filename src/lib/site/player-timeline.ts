// What the recording player needs to know about a recording before it plays: where each page
// starts, which pages have no video, and the stretches where nothing happened (skipped when
// "Skip idle" is on). Times are milliseconds from the first recorded event.

export type RecEvent = { type: number; timestamp: number; data?: unknown };
/** noVideo: the page (or its start, up to noVideoTo) shows the server's "No video for this page" card. */
export type PlayerPage = { at: number; path: string; vw: number; vh: number; noVideo: boolean; noVideoTo: number | null };
export type IdleStretch = { from: number; to: number };

/** Nothing happened for at least this long: the stretch is drawn as idle and skipped. */
export const IDLE_MS = 10_000;

// rrweb incremental sources that mean the visitor did something (mouse, scroll, typing, touch, resize, media, drag)
const ACTIVE_SOURCES = new Set([1, 2, 3, 4, 5, 6, 7, 12]);

const pathOf = (href: unknown) => {
  if (typeof href !== "string") return "/";
  try { const u = new URL(href); return u.pathname + (u.search.length > 1 ? u.search : ""); } catch { return href || "/"; }
};

/** Each page of the visit, in order: rrweb starts every page with a "meta" event (type 4). */
export function pagesOf(events: RecEvent[]): PlayerPage[] {
  if (!events.length) return [];
  const t0 = events[0].timestamp;
  const pages: PlayerPage[] = [];
  for (const e of events) {
    const off = e.timestamp - t0, last = pages[pages.length - 1];
    if (e.type === 4) {
      const d = (e.data ?? {}) as { href?: string; width?: number; height?: number };
      const path = pathOf(d.href);
      // The page's first picture was sent again: joinPages puts the card up to 1 ms before it. Same page, video from here.
      if (last?.noVideo && last.noVideoTo != null && path === last.path && off - last.noVideoTo <= 5) continue;
      pages.push({ at: off, path, vw: Number(d.width) || 1280, vh: Number(d.height) || 800, noVideo: false, noVideoTo: null });
    } else if (e.type === 5 && last && (e.data as { tag?: string } | undefined)?.tag === "sa-no-video") {
      last.noVideo = true; // the server's "No video for this page" card (replay.ts joinPages) ends here
      last.noVideoTo = off;
    }
  }
  if (!pages.length) pages.push({ at: 0, path: "/", vw: 1280, vh: 800, noVideo: false, noVideoTo: null });
  return pages;
}

/** The page on screen at a moment. */
export function pageIndexAt(pages: PlayerPage[], at: number): number {
  let i = 0;
  for (let k = 0; k < pages.length; k++) if (pages[k].at <= at + 1) i = k;
  return i;
}

/**
 * Stretches of at least IDLE_MS with no visitor activity. Activity is what rrweb saw (mouse, scroll,
 * typing, taps, a new page) plus the steps from the step list (`extra`, same time base), so a page
 * without video still counts the clicks we know about.
 */
export function idleStretches(events: RecEvent[], extra: number[] = [], minMs = IDLE_MS): IdleStretch[] {
  if (events.length < 2) return [];
  const t0 = events[0].timestamp, end = events[events.length - 1].timestamp - t0;
  const marks: number[] = [];
  for (const e of events) {
    const src = (e.data as { source?: number } | undefined)?.source;
    if (e.type === 2 || e.type === 4 || (e.type === 3 && src != null && ACTIVE_SOURCES.has(src))) marks.push(e.timestamp - t0);
  }
  for (const x of extra) if (x >= 0 && x <= end) marks.push(x);
  marks.push(end);
  marks.sort((a, b) => a - b);
  const out: IdleStretch[] = [];
  let last = 0;
  for (const m of marks) {
    if (m - last >= minMs) out.push({ from: last, to: m });
    last = Math.max(last, m);
  }
  return out;
}

/** "1:05" or "1:02:05". */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** "7 min 2 s", "45 s": how long an idle stretch lasted, for the "Skipped ..." note. */
export function spanText(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

export type BarScale = { toBar: (t: number) => number; fromBar: (f: number) => number };

/**
 * Where a moment sits on the timeline bar (0..1) and back. With `compress` (Skip idle on), the inside of
 * each idle stretch is squeezed to a short hatched piece, so the bar is spent on what the visitor did:
 * 30 seconds of shopping around a 7-minute pause no longer sits in the first few pixels.
 */
export function barScale(total: number, idle: IdleStretch[], compress: boolean, edge = 1500): BarScale {
  const T = Math.max(1, total);
  if (!compress) return { toBar: (t) => Math.max(0, Math.min(1, t / T)), fromBar: (f) => Math.max(0, Math.min(1, f)) * T };
  const cuts = idle.map((g) => ({ a: g.from + edge, b: g.to - edge })).filter((c) => c.b - c.a > 0);
  const squeezed = cuts.reduce((s, c) => s + (c.b - c.a), 0);
  const keep = Math.max(1000, (T - squeezed) * 0.025);
  // [real start, real end, bar start, bar end] pieces in order
  const segs: [number, number, number, number][] = [];
  let t = 0, v = 0;
  for (const c of cuts) {
    if (c.a > t) { segs.push([t, c.a, v, v + (c.a - t)]); v += c.a - t; }
    const w = Math.min(c.b - c.a, keep);
    segs.push([c.a, c.b, v, v + w]); v += w; t = c.b;
  }
  if (T > t) { segs.push([t, T, v, v + (T - t)]); v += T - t; }
  const V = Math.max(1, v);
  return {
    toBar: (x) => {
      const r = Math.max(0, Math.min(T, x));
      for (const [a, b, va, vb] of segs) if (r <= b) return (va + (b > a ? ((r - a) / (b - a)) * (vb - va) : 0)) / V;
      return 1;
    },
    fromBar: (f) => {
      const y = Math.max(0, Math.min(1, f)) * V;
      for (const [a, b, va, vb] of segs) if (y <= vb) return a + (vb > va ? ((y - va) / (vb - va)) * (b - a) : 0);
      return T;
    },
  };
}
