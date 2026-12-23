"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import "@rrweb/replay/dist/style.css";

type Point = { s: string | null; fx: number; fy: number; x: number; y: number; dw: number; dh: number };
type Top = { el: string; text: string; sel: string | null; href: string | null; n: number; sessions: number };
type Heat = { points: Point[]; total: number; views: number; reached: number[]; reachSamples: number; top: Top[] };
type Snap = { vw: number; vh: number; takenAt: string; events: { type: number; timestamp: number }[] };
export type HeatMode = "click" | "rage_click" | "dead_click" | "scroll";
type Box = { x: number; y: number; w: number; h: number };

const NAMES: Record<string, string> = { img: "Image", a: "Link", button: "Button", span: "Label", div: "Block", p: "Paragraph", li: "List item", svg: "Icon", h1: "Heading", h2: "Heading", input: "Field", summary: "Expandable row", checkout_button: "Checkout button" };
function label(t: Top) {
  const tag = t.el.split(/[#.]/)[0], rest = t.el.slice(tag.length).replace(/^[#.]/, "");
  if (t.text) return `${tag === "img" ? "Image " : ""}“${t.text.length > 38 ? `${t.text.slice(0, 36)}…` : t.text}”`;
  return `${NAMES[tag] ?? tag}${rest ? ` (${rest.slice(0, 26)})` : ""}`;
}
// classic heat ramp: faint blue where a few people clicked, through green and yellow, to red where most did
const STOPS: [number, [number, number, number]][] = [[0, [59, 108, 246]], [0.35, [34, 199, 160]], [0.6, [255, 212, 0]], [0.8, [255, 138, 0]], [1, [230, 0, 0]]];
const RAMP = (() => {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = i / 255; let k = 0;
    while (k < STOPS.length - 2 && v > STOPS[k + 1][0]) k++;
    const [a, ca] = STOPS[k], [b, cb] = STOPS[k + 1], f = Math.max(0, Math.min(1, (v - a) / (b - a)));
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = ca[c] + (cb[c] - ca[c]) * f;
  }
  return lut;
})();
const reachColor = (v: number) => { const i = Math.round(Math.max(0, Math.min(1, v)) * 255) * 3; return `rgba(${RAMP[i]},${RAMP[i + 1]},${RAMP[i + 2]},0.34)`; };

/**
 * Make the saved copy look like the finished page: end every entrance animation at once, show sections a theme
 * reveals on scroll (they stay hidden in a copy, since its scripts don't run), bring back a header that hid itself
 * on scroll, and load images that a lazy-loader script would have filled in.
 */
const SETTLE_CSS = `
*,*::before,*::after{animation-delay:0s!important;animation-duration:0s!important;transition:none!important}
.scroll-trigger,.scroll-trigger--offscreen,[data-aos],.aos-init,.aos-animate,.wow,.reveal-on-scroll,[data-animate],[class*="animate--"]{opacity:1!important;transform:none!important;visibility:visible!important}
.shopify-section-header-hidden,.header--hidden,.header-hidden{transform:none!important;top:0!important}
img.lazyload,img.lazyloading,img[data-src]{opacity:1!important}
.replayer-mouse,.replayer-mouse-tail{display:none!important}`;
function settle(doc: Document | null | undefined) {
  if (!doc?.head) return;
  const st = doc.createElement("style");
  st.textContent = SETTLE_CSS;
  doc.head.appendChild(st);
  doc.querySelectorAll<HTMLImageElement>("img[data-src]:not([src]),img[data-src][src^='data:']").forEach((im) => { im.src = im.getAttribute("data-src") ?? ""; });
  doc.querySelectorAll<HTMLImageElement>("img[data-srcset]:not([srcset])").forEach((im) => { im.srcset = im.getAttribute("data-srcset") ?? ""; });
  doc.querySelectorAll<HTMLImageElement>("img[loading='lazy']").forEach((im) => { im.loading = "eager"; });
}

/** Clicks (or scroll reach) drawn over a saved copy of the real page. Scroll the frame like the page itself. */
export function HeatmapView({ path, device, mode, from, to }: { path: string; device: "desktop" | "mobile"; mode: HeatMode; from: string; to: string }) {
  const outer = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), layer = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const rects = useRef(new Map<string, Box | null>());
  const [heat, setHeat] = useState<Heat | null>(null);
  const [snapState, setSnapState] = useState<"loading" | "ok" | "none" | "locked">("loading");
  const [dims, setDims] = useState({ w: device === "mobile" ? 390 : 1280, h: 2400, vh: device === "mobile" ? 760 : 800, scale: 0.6 });
  const [takenAt, setTakenAt] = useState<string | null>(null);
  const [hover, setHover] = useState<Box | null>(null);
  const [marks, setMarks] = useState<{ y: number; text: string }[]>([]);

  const rectOf = useCallback((sel: string | null): Box | null => {
    if (!sel) return null;
    const cache = rects.current;
    if (cache.has(sel)) return cache.get(sel) ?? null;
    let box: Box | null = null;
    try {
      const doc = frame.current?.contentDocument, win = frame.current?.contentWindow;
      const el = doc?.querySelector(sel);
      if (el && win) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) box = { x: r.left + win.scrollX, y: r.top + win.scrollY, w: r.width, h: r.height }; }
    } catch { /* selector from an older page layout */ }
    cache.set(sel, box);
    return box;
  }, []);

  useEffect(() => {
    let dead = false;
    type Rep = { pause: (t?: number) => void; destroy?: () => void; iframe: HTMLIFrameElement };
    let replayer: Rep | null = null;
    setHeat(null); setSnapState("loading"); setHover(null); setMarks([]); rects.current = new Map();
    const stageEl = stage.current, outerEl = outer.current;
    if (stageEl) stageEl.innerHTML = "";
    frame.current = null;
    (async () => {
      const qs = new URLSearchParams({ path, device, mode: mode === "scroll" ? "click" : mode, from, to });
      const [hr, sr] = await Promise.all([fetch(`/api/site/heat?${qs}`), fetch(`/api/site/snapshot?${new URLSearchParams({ path, device })}`)]);
      if (dead) return;
      const h: Heat = hr.ok ? await hr.json() : { points: [], total: 0, views: 0, reached: [], reachSamples: 0, top: [] };
      let w = device === "mobile" ? 390 : 1280, vh = device === "mobile" ? 760 : 800, docH = 0;
      let state: "ok" | "none" | "locked" = sr.status === 403 ? "locked" : "none";
      if (sr.ok && stageEl) {
        try {
          const snap: Snap = await sr.json();
          const ev = snap.events.sort((a, b) => a.timestamp - b.timestamp);
          if (ev.length >= 2 && ev.some((e) => e.type === 2)) {
            w = snap.vw || w; vh = Math.min(snap.vh || vh, 1100);
            const { Replayer } = await import("@rrweb/replay");
            if (dead) return;
            // pauseAnimation off: rrweb freezes CSS animations while paused, and the theme's fade/slide-in
            // sections start at opacity 0.01, so a paused copy showed most of the page blank.
            const rep = new Replayer(ev as never, { root: stageEl, mouseTail: false, showWarning: false, skipInactive: false, triggerFocus: false, pauseAnimation: false } as never) as unknown as Rep;
            replayer = rep;
            // The page right after it was copied, before the visitor opened drawers or pop-ups.
            const full = ev.find((e) => e.type === 2)!;
            rep.pause(Math.min(ev[ev.length - 1].timestamp, full.timestamp + 2000) - ev[0].timestamp);
            const iframe = rep.iframe;
            settle(iframe.contentDocument);
            frame.current = iframe;
            iframe.setAttribute("width", String(w)); iframe.setAttribute("height", String(vh));
            iframe.style.width = `${w}px`; iframe.style.height = `${vh}px`;
            await new Promise((r) => setTimeout(r, 1400)); // let styles and images arrive
            if (dead) return;
            const d = iframe.contentDocument;
            if (d) { docH = Math.max(d.documentElement.scrollHeight, d.body ? d.body.scrollHeight : 0); iframe.contentWindow?.scrollTo(0, 0); }
            setTakenAt(snap.takenAt);
            state = "ok";
          }
        } catch { state = "none"; }
      }
      if (!docH) {
        const hs = h.points.map((p) => p.dh).filter(Boolean).sort((a, b) => a - b);
        docH = hs.length ? hs[Math.floor(hs.length / 2)] : 2400;
      }
      docH = Math.min(docH, 16000);
      const avail = (outerEl?.parentElement?.clientWidth ?? 800) - 2;
      const scale = Math.min(1, avail / w);
      if (dead) return;
      setDims({ w, h: docH, vh: Math.min(vh, docH), scale });
      setSnapState(state);
      setHeat(h);
      if (outerEl) outerEl.scrollTop = 0;
    })();
    return () => { dead = true; try { (replayer as Rep | null)?.destroy?.(); } catch { /* gone */ } };
  }, [path, device, mode, from, to]);

  // draw once the data and the page copy are both in place
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !heat) return;
    const { w, h } = dims;
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    if (mode === "scroll") {
      const out: { y: number; text: string }[] = [];
      if (heat.reachSamples) {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        heat.reached.forEach((v, i) => g.addColorStop((i + 0.5) / 20, reachColor(v)));
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
        for (const t of [0.75, 0.5, 0.25]) {
          const i = heat.reached.findIndex((v) => v < t);
          if (i > 0) out.push({ y: (i / 20) * h, text: `Fewer than ${t * 100}% of visitors get past here` });
        }
      }
      out.push({ y: dims.vh, text: "What they see without scrolling ends here" });
      setMarks(out.sort((a, b) => a.y - b.y));
      return;
    }
    setMarks([]);
    const R = w < 768 ? 26 : 34;
    const pts = heat.points.map((p) => {
      const b = rectOf(p.s);
      if (b) return { x: b.x + p.fx * b.w, y: b.y + p.fy * b.h };
      return { x: Math.max(0, Math.min(w, w / 2 + (p.x - (p.dw || w) / 2))), y: p.dh ? p.y * (h / p.dh) : p.y };
    }).filter((p) => p.y >= 0 && p.y <= h);
    if (!pts.length) return;
    const cells = new Map<string, number>(); let max = 1;
    for (const p of pts) { const k = `${Math.round(p.x / R)}|${Math.round(p.y / R)}`; const c = (cells.get(k) ?? 0) + 1; cells.set(k, c); if (c > max) max = c; }
    const a = Math.max(0.05, Math.min(0.75, 1.5 / max));
    for (const p of pts) {
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R);
      g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.fillRect(p.x - R, p.y - R, R * 2, R * 2);
    }
    for (let y0 = 0; y0 < h; y0 += 1500) {
      const hh = Math.min(1500, h - y0);
      const img = ctx.getImageData(0, y0, w, hh), d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const al = d[i + 3];
        if (!al) continue;
        const j = Math.min(255, Math.round(al * 1.15)) * 3;
        d[i] = RAMP[j]; d[i + 1] = RAMP[j + 1]; d[i + 2] = RAMP[j + 2]; d[i + 3] = Math.min(225, 70 + al * 1.6);
      }
      ctx.putImageData(img, 0, y0);
    }
    if (mode !== "click" && pts.length <= 400) {
      for (const p of pts) { ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.fillStyle = mode === "rage_click" ? "#dc3c3d" : "#fbb315"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#fff"; ctx.stroke(); }
    }
  }, [heat, dims, mode, rectOf]);

  const onScroll = () => {
    const y = (outer.current?.scrollTop ?? 0) / dims.scale;
    try { frame.current?.contentWindow?.scrollTo(0, y); } catch { /* not ready */ }
    if (layer.current) layer.current.style.transform = `translateY(${-y}px)`;
  };
  const jump = (b: Box | null) => { if (b && outer.current) outer.current.scrollTo({ top: Math.max(0, (b.y - 160) * dims.scale), behavior: "smooth" }); };

  const noun = mode === "rage_click" ? "rage clicks" : mode === "dead_click" ? "dead clicks" : "clicks";
  const viewH = Math.round(dims.vh * dims.scale);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0">
        <div className="muted mb-2 flex flex-wrap justify-between gap-2 text-xs">
          <span>
            {!heat ? "Loading…" : mode === "scroll" ? `${heat.reachSamples.toLocaleString()} page views measured` : `${heat.total.toLocaleString()} ${noun} from ${heat.views.toLocaleString()} visits to this page`}
            {heat && mode !== "scroll" && heat.total > heat.points.length ? ` (latest ${heat.points.length.toLocaleString()} drawn)` : ""}
          </span>
          <span>
            {snapState === "ok" && takenAt ? `Page as a visitor saw it on ${new Date(takenAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. Scroll inside the frame.`
              : snapState === "none" ? "No saved copy of this page yet, so the clicks are drawn on a blank page. It appears after the next recorded visit."
              : snapState === "locked" ? "Sign in to see the page picture." : ""}
          </span>
        </div>
        <div ref={outer} onScroll={onScroll} className="heat-stage mx-auto max-w-full overflow-y-auto overflow-x-hidden rounded-lg border border-[var(--border)] bg-white" style={{ width: Math.round(dims.w * dims.scale) + 2, height: Math.min(viewH, 760) }}>
          <div style={{ height: Math.round(dims.h * dims.scale), position: "relative" }}>
            <div style={{ position: "sticky", top: 0, height: Math.min(viewH, 760), overflow: "hidden" }}>
              <div style={{ width: dims.w, height: dims.vh, transform: `scale(${dims.scale})`, transformOrigin: "0 0", position: "relative" }}>
                <div ref={stage} />
                {snapState === "ok" && mode !== "scroll" && <div style={{ position: "absolute", inset: 0, background: "rgba(12,14,24,.16)" }} />}
                <div ref={layer} style={{ position: "absolute", left: 0, top: 0, width: dims.w, height: dims.h, willChange: "transform" }}>
                  <canvas ref={canvas} style={{ position: "absolute", left: 0, top: 0 }} />
                  {marks.map((m) => (
                    <div key={m.text} style={{ position: "absolute", left: 0, right: 0, top: m.y, borderTop: "3px dashed #191919" }}>
                      <span style={{ position: "absolute", left: 12, top: 6, background: "#191919", color: "#fff", borderRadius: 6, padding: `${4 / dims.scale}px ${8 / dims.scale}px`, fontSize: 12 / dims.scale, whiteSpace: "nowrap" }}>{m.text}</span>
                    </div>
                  ))}
                  {hover && <div style={{ position: "absolute", left: hover.x - 3, top: hover.y - 3, width: hover.w + 6, height: hover.h + 6, border: `${3 / dims.scale}px solid #fff`, outline: `${2 / dims.scale}px solid #191919`, borderRadius: 6, boxShadow: "0 0 0 9999px rgba(0,0,0,.25)" }} />}
                </div>
              </div>
            </div>
          </div>
        </div>
        {mode === "scroll" ? (
          <div className="muted mt-2 flex items-center gap-2 text-xs"><span>Few visitors reach</span><span className="h-2 w-40 rounded" style={{ background: "linear-gradient(90deg,#3b6cf6,#22c7a0,#ffd400,#ff8a00,#e60000)" }} /><span>Almost everyone sees</span></div>
        ) : (
          <div className="muted mt-2 flex items-center gap-2 text-xs"><span>Few {noun}</span><span className="h-2 w-40 rounded" style={{ background: "linear-gradient(90deg,#3b6cf6,#22c7a0,#ffd400,#ff8a00,#e60000)" }} /><span>Most {noun}</span></div>
        )}
      </div>

      <div className="card self-start p-3">
        {mode === "scroll" ? (
          <>
            <div className="section mb-2">How far down people get</div>
            {heat?.reachSamples ? (
              <div className="space-y-1">
                {[0, 2, 4, 6, 8, 10, 12, 14, 16, 18].map((i) => (
                  <div key={i} className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-2 text-xs">
                    <span className="muted">{i === 0 ? "Top" : `${i * 5}% down`}</span>
                    <span className="h-1.5 rounded bg-[var(--grid)]"><span className="block h-1.5 rounded" style={{ width: `${heat.reached[i] * 100}%`, background: "var(--series-1)" }} /></span>
                    <span className="text-right tabular-nums">{Math.round(heat.reached[i] * 100)}%</span>
                  </div>
                ))}
                <p className="muted pt-2 text-xs">Share of visitors who scrolled at least that far.</p>
              </div>
            ) : <p className="muted text-sm">No scroll measurements for this page and device yet.</p>}
          </>
        ) : (
          <>
            <div className="section mb-2">{mode === "click" ? "Most clicked" : mode === "rage_click" ? "Most rage-clicked" : "Clicked, but nothing happens"}</div>
            {heat?.top.length ? heat.top.map((t, i) => (
              <button key={i} type="button" className="block w-full rounded-md px-1.5 py-1.5 text-left hover:bg-[var(--grid)]"
                onMouseEnter={() => setHover(rectOf(t.sel))} onMouseLeave={() => setHover(null)} onClick={() => jump(rectOf(t.sel))} title={t.el}>
                <div className="flex justify-between gap-2 text-sm"><span className="truncate"><span className="muted mr-1 tabular-nums">{i + 1}</span>{label(t)}</span><span className="shrink-0 tabular-nums">{t.n.toLocaleString()}</span></div>
                <div className="mt-1 h-1.5 rounded bg-[var(--grid)]"><div className="h-1.5 rounded" style={{ width: `${(t.n / heat.top[0].n) * 100}%`, background: mode === "rage_click" ? "var(--st-critical)" : mode === "dead_click" ? "var(--st-warn)" : "var(--series-1)" }} /></div>
                <div className="muted mt-0.5 text-xs">{heat.total ? `${Math.round((t.n / heat.total) * 100)}% of ${noun}` : ""} · {t.sessions.toLocaleString()} visits{t.href ? ` · goes to ${t.href}` : ""}</div>
              </button>
            )) : <p className="muted text-sm">{heat ? `No ${noun} recorded on this page for this device and date range.` : "Loading…"}</p>}
            {heat && heat.top.length > 0 && <p className="muted pt-2 text-xs">Hover a row to see it on the page; click to scroll there.</p>}
          </>
        )}
      </div>
    </div>
  );
}
