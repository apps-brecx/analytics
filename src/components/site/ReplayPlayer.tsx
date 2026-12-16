"use client";
import { useEffect, useRef, useState } from "react";
import "rrweb-player/dist/style.css";

export type TimelineItem = { t: number; kind: "page" | "click" | "cart" | "checkout" | "buy" | "rage" | "dead" | "error" | "search" | "other"; label: string; sub?: string };
const DOT: Record<TimelineItem["kind"], string> = {
  page: "var(--series-1)", click: "var(--text-secondary)", cart: "var(--series-4)", checkout: "var(--series-3)", buy: "var(--st-good)",
  rage: "var(--st-critical)", dead: "var(--st-warn)", error: "var(--series-5)", search: "var(--series-7)", other: "var(--border)",
};
type PlayerLike = { goto: (ms: number, play?: boolean) => void; addEventListener: (ev: string, fn: (p: unknown) => void) => void; $destroy?: () => void; getReplayer?: () => { pause: () => void } };
const clockOf = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** Plays a recorded visit next to a step-by-step list of what the visitor did. Click a step to jump there. */
export function ReplayPlayer({ sessionId, items, sessionStart, why }: { sessionId: string; items: TimelineItem[]; sessionStart: number; why?: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<PlayerLike | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "none" | "locked" | "error">("loading");
  const [start, setStart] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [hideClicks, setHideClicks] = useState(false);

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
        const height = Math.max(260, Math.min(Math.round(width * 0.62), window.innerHeight - 250));
        const p = new Player({ target: box.current, props: { events: events as never, width, height, autoPlay: true, skipInactive: true, speedOption: [1, 2, 4, 8], mouseTail: false, inactiveColor: "#d9d9d9" } }) as unknown as PlayerLike;
        player.current = p;
        p.addEventListener("ui-update-current-time", (e) => setNow(Number((e as { payload: number }).payload) || 0));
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

  const base = start ?? sessionStart;
  const shown = hideClicks ? items.filter((i) => i.kind !== "click" && i.kind !== "error") : items;
  let current = -1;
  shown.forEach((it, i) => { if (it.t - base <= now + 300) current = i; });

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div>
        <div ref={box} className={status === "ready" || status === "loading" ? "" : "hidden"} />
        {status === "loading" && <div className="card muted p-10 text-center text-sm">Loading the recording…</div>}
        {status === "none" && <div className="card p-8 text-center text-sm"><div className="font-medium">No recording for this visit</div><div className="mt-1">{why ?? "Video starts about 1 to 3 seconds after a page is usable."}</div><div className="muted mt-2 text-xs">Visits that left within the first seconds, visits that only touched checkout, older phones with little memory, and visitors who declined tracking have the step list on the right but no video.</div></div>}
        {status === "locked" && <div className="card p-8 text-center text-sm"><div className="font-medium">Sign in to watch recordings</div><div className="muted mt-1"><a className="underline" href="/signin">Sign in</a> once on this device.</div></div>}
        {status === "error" && <div className="card p-8 text-center text-sm text-[var(--bad-text)]">The recording could not be loaded. Reload the page to try again.</div>}
      </div>
      <div className="card flex max-h-[78vh] flex-col">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
          <span className="section">What they did</span>
          <label className="muted flex items-center gap-1 text-xs"><input type="checkbox" checked={hideClicks} onChange={(e) => setHideClicks(e.target.checked)} /> Key moments only</label>
        </div>
        <ol className="overflow-y-auto px-1 py-1 text-sm">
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
