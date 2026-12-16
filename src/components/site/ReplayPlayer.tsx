"use client";
import { useEffect, useRef, useState } from "react";
import "rrweb-player/dist/style.css";

export type TimelineItem = { t: number; kind: "page" | "click" | "cart" | "checkout" | "buy" | "rage" | "dead" | "error" | "search" | "note" | "other"; label: string; sub?: string };
const DOT: Record<TimelineItem["kind"], string> = {
  page: "var(--series-1)", click: "var(--text-secondary)", cart: "var(--series-4)", checkout: "var(--series-3)", buy: "var(--st-good)",
  rage: "var(--st-critical)", dead: "var(--st-warn)", error: "var(--series-5)", search: "var(--series-7)", note: "var(--accent)", other: "var(--border)",
};
type PlayerLike = { goto: (ms: number, play?: boolean) => void; addEventListener: (ev: string, fn: (p: unknown) => void) => void; $destroy?: () => void; getReplayer?: () => { pause: () => void }; getMetaData?: () => { totalTime: number } };
const CONTROLS = 80; // rrweb-player's control bar under the video
const clockOf = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** Plays a recorded visit next to a step-by-step list of what the visitor did. Click a step to jump there. */
export function ReplayPlayer({ sessionId, items, sessionStart, why }: { sessionId: string; items: TimelineItem[]; sessionStart: number; why?: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<PlayerLike | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "none" | "locked" | "error">("loading");
  const [start, setStart] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [hideClicks, setHideClicks] = useState(false);
  const [boxH, setBoxH] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const hoverList = useRef(false);

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const res = await fetch(`/api/site/replay/${sessionId}`);
        if (res.status === 403) return setStatus("locked");
        if (res.status === 404) return setStatus("none");
        if (!res.ok) return setStatus("error");
        const events = (await res.json()) as { type: number; timestamp: number }[];
        if (dead) return;
        if (events.length < 2 || !events.some((e) => e.type === 2)) return setStatus("none");
        events.sort((a, b) => a.timestamp - b.timestamp);
        const { default: Player } = await import("rrweb-player");
        if (dead || !box.current) return;
        box.current.innerHTML = "";
        const width = Math.max(320, box.current.clientWidth);
        // Video plus its timeline bar fit the window, so the bar can be reached without scrolling.
        const top = box.current.getBoundingClientRect().top + window.scrollY;
        const room = window.innerHeight - Math.min(top, 460) - CONTROLS - 24;
        const height = Math.max(260, Math.min(Math.round(width * 0.62), room));
        const p = new Player({ target: box.current, props: { events: events as never, width, height, autoPlay: true, skipInactive: true, speedOption: [1, 2, 4, 8], mouseTail: false, inactiveColor: "#d9d9d9" } }) as unknown as PlayerLike;
        player.current = p;
        setBoxH(height + CONTROLS);
        const first = events[0].timestamp;
        p.addEventListener("ui-update-current-time", (e) => {
          const at = Number((e as { payload: number }).payload) || 0;
          setNow(at);
          // The moment on screen, for "add a note at this moment".
          (window as unknown as { __saReplayAt?: number }).__saReplayAt = first + at;
        });
        // Back 10 seconds and forward 15 seconds, on either side of the play button.
        const skip = (ms: number) => {
          const total = p.getMetaData?.().totalTime ?? 0;
          const cur = (p.getReplayer?.() as unknown as { getCurrentTime?: () => number })?.getCurrentTime?.() ?? 0;
          p.goto(Math.max(0, Math.min(total, cur + ms)));
        };
        const btns = box.current.querySelector<HTMLElement>(".rr-controller__btns");
        if (btns && btns.firstElementChild) {
          const mk = (label: string, title: string, ms: number) => {
            const b = document.createElement("button");
            b.type = "button"; b.className = "sa-skip"; b.textContent = label; b.title = title; b.setAttribute("aria-label", title);
            b.addEventListener("click", () => skip(ms));
            return b;
          };
          const play = btns.firstElementChild;
          btns.insertBefore(mk("−10s", "Back 10 seconds", -10_000), play);
          play.after(mk("+15s", "Forward 15 seconds", 15_000));
        }
        let playing = true;
        p.addEventListener("ui-update-player-state", (e) => { playing = (e as { payload: string }).payload === "playing"; });
        // Drag along the timeline bar to move through the video (the player itself only jumps on a click).
        const bar = box.current.querySelector<HTMLElement>(".rr-progress");
        if (bar) {
          const at = (x: number) => { const r = bar.getBoundingClientRect(); const total = p.getMetaData?.().totalTime ?? 0; return Math.max(0, Math.min(1, (x - r.left) / r.width)) * total; };
          bar.addEventListener("pointerdown", (ev) => {
            if (ev.button !== 0) return;
            const resume = playing; let raf = 0, last = at(ev.clientX);
            p.goto(last, false);
            const move = (m: PointerEvent) => { last = at(m.clientX); if (!raf) raf = requestAnimationFrame(() => { raf = 0; p.goto(last, false); }); };
            const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); cancelAnimationFrame(raf); p.goto(last, resume); };
            window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
            ev.preventDefault();
          });
        }
        setStart(events[0].timestamp);
        setStatus("ready");
      } catch { if (!dead) setStatus("error"); }
    })();
    return () => { dead = true; try { player.current?.getReplayer?.().pause(); player.current?.$destroy?.(); } catch { /* already gone */ } player.current = null; };
  }, [sessionId]);

  // The visit breakdown's times ask to play from a moment.
  useEffect(() => {
    const on = (e: Event) => {
      const ts = Number((e as CustomEvent<{ ts: number }>).detail?.ts);
      if (!player.current || start == null || !Number.isFinite(ts)) return;
      player.current.goto(Math.max(0, ts - start - 1500), true);
      box.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    window.addEventListener("replay:goto", on);
    return () => window.removeEventListener("replay:goto", on);
  }, [start]);

  // Left and right arrow keys move 5 seconds back or forward.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!player.current || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const total = player.current.getMetaData?.().totalTime ?? 0;
      const cur = (player.current.getReplayer?.() as unknown as { getCurrentTime?: () => number })?.getCurrentTime?.() ?? 0;
      player.current.goto(Math.max(0, Math.min(total, cur + (e.key === "ArrowLeft" ? -5000 : 5000))));
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const base = start ?? sessionStart;
  const shown = hideClicks ? items.filter((i) => i.kind !== "click" && i.kind !== "error") : items;
  let current = -1;
  shown.forEach((it, i) => { if (it.t - base <= now + 300) current = i; });
  // The step playing now stays in view in the list, unless the mouse is over the list (someone reading or scrolling it).
  useEffect(() => {
    const ol = list.current; if (!ol || current < 0 || hoverList.current || status !== "ready") return;
    const li = ol.children[current] as HTMLElement | undefined; if (!li) return;
    if (li.offsetTop < ol.scrollTop || li.offsetTop + li.offsetHeight > ol.scrollTop + ol.clientHeight - 64) ol.scrollTo({ top: Math.max(0, li.offsetTop - ol.clientHeight / 3), behavior: "smooth" });
  }, [current, status]);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div>
        <div ref={box} className={`replay-box ${status === "ready" || status === "loading" ? "" : "hidden"}`} />
        {status === "loading" && <div className="card muted p-10 text-center text-sm">Loading the recording…</div>}
        {status === "none" && <div className="card p-8 text-center text-sm"><div className="font-medium">No recording for this visit</div><div className="mt-1">{why ?? "Video starts about 1 to 3 seconds after a page is usable."}</div><div className="muted mt-2 text-xs">Visits that left within the first seconds, visits that only touched checkout, older phones with little memory, and visitors who declined tracking have the step list on the right but no video.</div></div>}
        {status === "locked" && <div className="card p-8 text-center text-sm"><div className="font-medium">Sign in to watch recordings</div><div className="muted mt-1"><a className="underline" href="/signin">Sign in</a> once on this device.</div></div>}
        {status === "error" && <div className="card p-8 text-center text-sm text-[var(--bad-text)]">The recording could not be loaded. Reload the page to try again.</div>}
      </div>
      <div className="card flex min-h-0 flex-col" style={{ maxHeight: boxH ? Math.max(boxH, 360) : "78vh" }}>
        <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
          <span className="section">What they did</span>
          <label className="muted flex items-center gap-1 text-xs"><input type="checkbox" checked={hideClicks} onChange={(e) => setHideClicks(e.target.checked)} /> Key moments only</label>
        </div>
        <ol ref={list} onMouseEnter={() => { hoverList.current = true; }} onMouseLeave={() => { hoverList.current = false; }} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-16 pt-1 text-sm">
          {shown.map((it, i) => {
            const off = it.t - base;
            const can = status === "ready";
            return (
              <li key={i}>
                <button type="button" disabled={!can} onClick={() => player.current?.goto(Math.max(0, off - 1200), true)}
                  className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left ${can ? "hover:bg-[var(--grid)]" : "cursor-default"} ${i === current && can ? "bg-[var(--grid)]" : ""}`}>
                  <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DOT[it.kind] }} />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate ${it.kind === "rage" || it.kind === "buy" ? "font-semibold" : ""} ${it.kind === "click" || it.kind === "error" ? "text-[13px]" : ""}`} title={it.label}>{it.label}</span>
                    {it.sub && <span className="muted block truncate text-xs" title={it.sub}>{it.sub}</span>}
                  </span>
                  <span className="muted shrink-0 text-xs tabular-nums">{clockOf(it.t - sessionStart)}</span>
                </button>
              </li>
            );
          })}
          {!shown.length && <li className="muted px-2 py-3 text-sm">Nothing recorded for this visit.</li>}
        </ol>
      </div>
    </div>
  );
}
