"use client";
import { UrlActions, UrlText } from "@/components/url/UrlText";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "@rrweb/replay/dist/style.css";
import { IDLE_MS, barScale, clockText, idleStretches, pageIndexAt, pagesOf, spanText, type BarScale, type IdleStretch, type PlayerPage, type RecEvent } from "@/lib/site/player-timeline";
import { popupLabel, readPopups, type Press } from "@/lib/site/player-popups";
import type { CkInfo } from "@/lib/site/checkout-screen";
import type { Scene } from "@/lib/site/scenario";
import { CheckoutEnd, CheckoutStage } from "./CheckoutStage";
import { ReplayInStore } from "./ReplayInStore";

export type TimelineItem = { t: number; kind: "page" | "click" | "cart" | "checkout" | "buy" | "rage" | "dead" | "error" | "search" | "note" | "popup" | "other"; label: string; sub?: string; url?: string; ck?: CkInfo };
/** Where the end-of-visit card links to in Shopify (the order, or the abandoned checkout). */
export type CheckoutLink = { href: string; label: string };
const DOT: Record<TimelineItem["kind"], string> = {
  page: "var(--series-1)", click: "var(--text-secondary)", cart: "var(--series-4)", checkout: "var(--series-3)", buy: "var(--st-good)",
  rage: "var(--st-critical)", dead: "var(--st-warn)", error: "var(--series-5)", search: "var(--series-7)", note: "var(--accent)", popup: "var(--series-6)", other: "var(--border-strong)",
};
// moments drawn as dots on the timeline (clicks and page changes would crowd it; pages show as breaks in the bar)
const MARKED = new Set<TimelineItem["kind"]>(["cart", "checkout", "buy", "rage", "dead", "error", "search", "note", "popup"]);
const SPEEDS = [0.5, 1, 1.5, 2, 4, 8];
const PREFS = "sa_player_v1";

type Rep = {
  play: (t?: number) => void; pause: (t?: number) => void; getCurrentTime: () => number; destroy?: () => void;
  getMetaData: () => { startTime: number; endTime: number; totalTime: number };
  setConfig: (c: Record<string, unknown>) => void; on: (ev: string, fn: (p: unknown) => void) => void;
};
// video: length of the recorded video. total: video plus the drawn checkout part after it (Shopify's checkout
// can't be video-recorded, so the player keeps going on a checkout screen drawn from the checkout steps).
type Info = { start: number; total: number; video: number; drawn: boolean; pages: PlayerPage[]; idle: IdleStretch[] };
type Status = "loading" | "ready" | "none" | "locked" | "error";
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const inField = (t: EventTarget | null) => { const el = t as HTMLElement | null; return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)); };

/** An opened popup stays on screen this long before "Skip idle" may move on, so there is time to see it. */
const POPUP_LOOK_MS = 3000;
/** A click or tap is marked from just before it (the page often changes at once, hiding what was pressed) to a moment after. */
const PRESS_BEFORE = 500, PRESS_AFTER = 900;

/** Plays a recorded visit next to a step-by-step list of what the visitor did. Click a step to jump there. */
export function ReplayPlayer({ sessionId, items: given, sessionStart, why, ckLink, scene }: { sessionId: string; scene: Scene; items: TimelineItem[]; sessionStart: number; why?: string | null; ckLink?: CheckoutLink | null }) {
  const shell = useRef<HTMLDivElement>(null), col = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null), thumb = useRef<HTMLDivElement>(null), clock = useRef<HTMLSpanElement>(null);
  const rep = useRef<Rep | null>(null);
  const [events, setEvents] = useState<RecEvent[] | null>(null); // for Replay: what the page looked like at a step
  const [status, setStatus] = useState<Status>("loading");
  const [info, setInfo] = useState<Info | null>(null);
  const [popups, setPopups] = useState<TimelineItem[]>([]); // read from the video once it has loaded
  const items = useMemo(() => (popups.length ? [...given, ...popups].sort((a, b) => a.t - b.t) : given), [given, popups]);
  const presses = useRef<Press[]>([]);
  const mark = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(0);
  const nowRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  const [ended, setEnded] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [skipIdle, setSkipIdle] = useState(true);
  const skipRef = useRef(true);
  const [view, setView] = useState({ vw: 1280, vh: 800 });
  const [box, setBox] = useState({ w: 0, h: 420 });
  const [askPad, setAskPad] = useState(0);
  const [full, setFull] = useState<false | "native" | "page">(false);
  const [toast, setToast] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ k: number; icon: "play" | "pause" } | null>(null);
  const [hideClicks, setHideClicks] = useState(false);
  const [hoverStep, setHoverStep] = useState<number | null>(null);
  const [shellH, setShellH] = useState<number | null>(null);
  const dragging = useRef(false);
  const bar = useMemo<BarScale>(() => barScale(info?.total ?? 1, info?.idle ?? [], skipIdle), [info, skipIdle]);
  const barRef = useRef(bar); barRef.current = bar;
  const list = useRef<HTMLOListElement>(null);
  const hoverList = useRef(false);
  // In the drawn checkout part the player runs its own clock: t at wall time `wall` (null = playing the video).
  const drawn = useRef<{ t: number; wall: number } | null>(null);
  const speedRef = useRef(1); speedRef.current = speed;
  const ckItems = useMemo(() => items.filter((i) => i.ck), [items]);

  // speed and skip-idle are remembered on this browser
  useEffect(() => {
    try { const p = JSON.parse(localStorage.getItem(PREFS) ?? "{}"); if (SPEEDS.includes(p.speed)) setSpeed(p.speed); if (typeof p.skip === "boolean") { setSkipIdle(p.skip); skipRef.current = p.skip; } } catch { /* defaults */ }
  }, []);
  const savePrefs = (p: { speed?: number; skip?: boolean }) => { try { localStorage.setItem(PREFS, JSON.stringify({ speed, skip: skipIdle, ...p })); } catch { /* private mode */ } };

  const say = useCallback((text: string) => { setToast(text); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2600); return () => clearTimeout(t); }, [toast]);

  // load the recording and start playing
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const res = await fetch(`/api/site/replay/${sessionId}`);
        if (res.status === 403) return setStatus("locked");
        if (res.status === 404) return setStatus("none");
        if (!res.ok) return setStatus("error");
        const events = (await res.json()) as RecEvent[];
        if (dead) return;
        if (events.length < 2 || !events.some((e) => e.type === 2)) return setStatus("none");
        events.sort((a, b) => a.timestamp - b.timestamp);
        setEvents(events);
        const { Replayer } = await import("@rrweb/replay");
        if (dead || !root.current) return;
        root.current.innerHTML = "";
        const start = events[0].timestamp, pages = pagesOf(events);
        const r = new Replayer(events as never, {
          root: root.current, skipInactive: false, mouseTail: false, showWarning: false, triggerFocus: false,
          // rrweb freezes CSS animations while paused; the theme's fade-in sections then stay almost invisible
          pauseAnimation: false, speed: 1,
        } as never) as unknown as Rep;
        rep.current = r;
        const video = Math.max(1, r.getMetaData().totalTime);
        // checkout steps after the video ends: the player plays on through them on a drawn checkout screen
        const tail = items.map((i) => ({ off: i.t - start, ck: !!i.ck })).filter((i) => i.off > video + 300);
        const isDrawn = tail.some((i) => i.ck);
        const total = isDrawn ? Math.max(video, tail[tail.length - 1].off + 3000) : video;
        const steps = items.map((i) => i.t - start).filter((x) => x >= 0 && x <= video);
        let pops: ReturnType<typeof readPopups>["moments"] = [];
        try { const got = readPopups(events); pops = got.moments; presses.current = got.presses.map((p) => ({ ...p, t: p.t - start })); } catch (e) { console.error("popups", e); } // the video plays without them
        setPopups(pops.map((p) => ({ t: p.t, kind: "popup", label: popupLabel(p) })));
        // a shopper reading a popup doesn't move: count it as activity, or "Skip idle" jumps over it
        for (const p of pops) for (const x of p.what === "close" ? [p.t - start] : [p.t - start, p.t - start + POPUP_LOOK_MS]) if (x <= video) steps.push(x);
        const idle = idleStretches(events, steps);
        if (isDrawn) {
          let prev = video;
          for (const x of [...tail.map((i) => i.off), total]) { if (x - prev >= IDLE_MS) idle.push({ from: prev, to: x }); prev = Math.max(prev, x); }
        }
        drawnTail.current = isDrawn;
        setInfo({ start, total, video, drawn: isDrawn, pages, idle });
        setView({ vw: pages[0].vw, vh: pages[0].vh });
        r.on("resize", (p) => { const d = p as { width: number; height: number }; if (d?.width && d?.height) setView({ vw: d.width, vh: d.height }); });
        // with a drawn checkout part, the clock carries on past the video's end (see the frame loop)
        r.on("finish", () => { if (drawnTail.current) return; playingRef.current = false; setPlaying(false); setEnded(true); });
        setStatus("ready");
      } catch (e) { console.error("replay", e); if (!dead) setStatus("error"); }
    })();
    return () => { dead = true; try { rep.current?.pause(); rep.current?.destroy?.(); } catch { /* already gone */ } rep.current = null; };
    // items only feed the idle calculation; reloading the video when a note is added would be worse
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const drawnTail = useRef(false);

  // Is this browser tab in view? A recording opened in a background tab waits until you look at it.
  const [tabShown, setTabShown] = useState(() => typeof document === "undefined" || document.visibilityState === "visible");
  useEffect(() => {
    const on = () => setTabShown(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", on);
    on();
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  // start playing from the beginning once the player has its size and the tab is in view
  const started = useRef(false);
  useEffect(() => {
    if (status !== "ready" || started.current || !rep.current || !box.w || !tabShown) return;
    started.current = true;
    rep.current.setConfig({ speed });
    rep.current.play(0); playingRef.current = true; setPlaying(true);
  }, [status, box.w, speed, tabShown]);

  // Leaving the tab pauses the video, and coming back carries on from the same moment
  // (otherwise it keeps running unseen, or jumps ahead when you come back).
  const pausedByTab = useRef(false);
  useEffect(() => {
    const r = rep.current; if (!r || !started.current) return;
    if (!tabShown && playingRef.current) { pauseNow(); pausedByTab.current = true; }
    else if (tabShown && pausedByTab.current) { pausedByTab.current = false; seek(nowRef.current, true); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabShown]);

  const seek = useCallback((t: number, play?: boolean) => {
    const r = rep.current; if (!r || !info) return;
    const at = clamp(t, 0, info.total);
    const go = (play ?? playingRef.current) && at < info.total;
    if (info.drawn && at >= info.video) {
      // the drawn checkout part: the video holds its last frame underneath, our own clock runs
      r.pause(info.video); drawn.current = { t: at, wall: performance.now() };
    } else {
      drawn.current = null;
      if (go) r.play(at); else r.pause(at);
    }
    playingRef.current = go; setPlaying(go);
    nowRef.current = at; setNow(at); setEnded(at >= info.total);
  }, [info]);
  const pauseNow = useCallback(() => {
    if (drawn.current) drawn.current = { t: nowRef.current, wall: performance.now() }; else rep.current?.pause();
    playingRef.current = false; setPlaying(false);
  }, []);

  const toggle = useCallback(() => {
    const r = rep.current; if (!r || !info) return;
    if (playingRef.current) { pauseNow(); setFlash({ k: Date.now(), icon: "pause" }); return; }
    const from = ended || nowRef.current >= info.total - 50 ? 0 : nowRef.current;
    seek(from, true); setEnded(false); setFlash({ k: Date.now(), icon: "play" });
  }, [info, ended, seek, pauseNow]);

  const jump = useCallback((ms: number) => seek(nowRef.current + ms), [seek]);
  const page = info ? pageIndexAt(info.pages, now) : 0;
  const gotoPage = useCallback((i: number) => { if (info && info.pages[i]) seek(info.pages[i].at + 1); }, [info, seek]);

  // the clock and the bar move every frame; idle stretches are jumped over when Skip idle is on
  useEffect(() => {
    if (status !== "ready" || !info) return;
    let raf = 0, lastSet = 0;
    const tick = () => {
      const r = rep.current; if (!r) return;
      const d = drawn.current;
      let t = clamp(d ? (playingRef.current ? d.t + (performance.now() - d.wall) * speedRef.current : d.t) : r.getCurrentTime(), 0, info.total);
      // the video has reached its end: carry on into the drawn checkout part
      if (!d && info.drawn && playingRef.current && !dragging.current && t >= info.video - 40) { r.pause(info.video); drawn.current = { t: info.video, wall: performance.now() }; t = info.video; }
      if (playingRef.current && skipRef.current && !dragging.current) {
        const gap = info.idle.find((g) => t >= g.from + 1500 && t < g.to - 1500);
        if (gap) {
          t = Math.max(t, gap.to - 1000);
          if (drawn.current) drawn.current = { t, wall: performance.now() }; else r.play(t);
          const inCk = !!drawn.current;
          const ck = items.some((i) => i.kind === "checkout" && i.t - info.start > gap.from && i.t - info.start < gap.to);
          say(`Skipped ${spanText(gap.to - gap.from)} ${inCk ? "in checkout with no activity" : ck ? "at Shopify checkout (can't be recorded)" : "with no activity"}`);
        }
      }
      if (drawn.current && playingRef.current && t >= info.total) {
        drawn.current = { t: info.total, wall: performance.now() }; playingRef.current = false; setPlaying(false); setEnded(true);
      }
      const m = mark.current;
      if (m) {
        // in screen time, so at 8x speed a tap is still seen
        const x = Math.max(1, speedRef.current), hit = presses.current.find((p) => t >= p.t - PRESS_BEFORE * x && t <= p.t + PRESS_AFTER * x);
        m.hidden = !hit;
        if (hit) {
          m.style.left = `${hit.x}px`; m.style.top = `${hit.y}px`;
          m.classList.toggle("down", t >= hit.t);
          m.dataset.say = hit.popup ? `${hit.touch ? "Tapped" : "Clicked"} ${hit.popup === "X" ? "the X" : hit.popup === "outside the popup" ? hit.popup : `“${hit.popup}”`}` : "";
        }
      }
      if (!dragging.current) {
        nowRef.current = t;
        const pct = `${barRef.current.toBar(t) * 100}%`;
        if (fill.current) fill.current.style.width = pct;
        if (thumb.current) thumb.current.style.left = pct;
        if (clock.current) clock.current.textContent = clockText(base + t);
        if (performance.now() - lastSet > 200) { lastSet = performance.now(); setNow(t); }
      }
      (window as unknown as { __saReplayAt?: number }).__saReplayAt = info.start + nowRef.current; // "add a note at this moment"
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // base is derived from info and sessionStart
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, info, items, say]);

  // The video fills the column and fits the window with its controls visible; full screen fills the screen.
  const fit = useCallback(() => {
    const sh = shell.current, st = stage.current; if (!sh || !st) return;
    const w = st.clientWidth;
    const chrome = sh.offsetHeight - st.offsetHeight;
    let h: number;
    if (full) h = window.innerHeight - chrome;
    else {
      const ideal = w * (info ? info.pages[0].vh / info.pages[0].vw : 0.62);
      // the round Ask button floats bottom-right; when it sits over the player, keep the controls above it
      const ask = document.querySelector(".ask-launch")?.getBoundingClientRect();
      const right = sh.getBoundingClientRect().right;
      const under = ask && ask.width && ask.left < right ? Math.max(0, window.innerHeight - ask.top + 6) : 0;
      // and the right-hand controls never sit where it floats
      setAskPad(ask && ask.width && ask.left < right && window.innerWidth >= 640 ? Math.round(right - ask.left + 4) : 0);
      // phones: leave room for the top bar and the bottom bar, so the controls stay uncovered
      if (window.innerWidth < 640) h = Math.min(ideal, window.innerHeight - chrome - 60 - (document.querySelector<HTMLElement>("nav.pn")?.offsetHeight ?? 0));
      else {
        const top = sh.getBoundingClientRect().top + window.scrollY;
        h = Math.min(ideal, window.innerHeight - Math.min(top, 460) - chrome - Math.max(20, under));
      }
      h = Math.max(h, 300);
    }
    setBox((b) => (b.w === w && b.h === Math.round(h) ? b : { w, h: Math.round(h) }));
    // first page's shape sets the height, so the box doesn't jump when a later page has another size
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, info?.pages[0]?.vw, info?.pages[0]?.vh]);
  useEffect(() => {
    fit();
    const ro = new ResizeObserver(() => fit());
    if (col.current) ro.observe(col.current);
    window.addEventListener("resize", fit);
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); };
  }, [fit, status]);
  useEffect(() => {
    const sh = shell.current; if (!sh) return;
    const ro = new ResizeObserver(() => setShellH(sh.offsetHeight));
    ro.observe(sh);
    return () => ro.disconnect();
  }, [status]);

  // full screen: the browser's own where it exists, otherwise the player covers the page (iPhone)
  const toggleFull = useCallback(async () => {
    const sh = shell.current; if (!sh) return;
    if (full === "native") { await document.exitFullscreen?.().catch(() => {}); return; }
    if (full === "page") { setFull(false); return; }
    if (sh.requestFullscreen) { try { await sh.requestFullscreen(); return; } catch { /* fall through */ } }
    setFull("page");
  }, [full]);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === shell.current ? "native" : false);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  // keys: space or K play/pause, arrows 5 s, shift+arrows previous/next page, F full screen, Esc leaves it
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (status !== "ready" || inField(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (k === " " || k === "k" || k === "K") { if (k === " " && (e.target as HTMLElement)?.closest?.("button,a")) return; toggle(); }
      else if (k === "ArrowLeft" || k === "ArrowRight") { const d = k === "ArrowLeft" ? -1 : 1; if (e.shiftKey) gotoPage(clamp(page + d, 0, (info?.pages.length ?? 1) - 1)); else jump(d * 5000); }
      else if (k === "f" || k === "F") toggleFull();
      else if (k === "Escape" && full === "page") setFull(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [status, toggle, jump, gotoPage, page, info, toggleFull, full]);

  // The visit breakdown's and notes' times ask to play from a moment.
  useEffect(() => {
    const on = (e: Event) => {
      const ts = Number((e as CustomEvent<{ ts: number }>).detail?.ts);
      if (!info || !Number.isFinite(ts)) return;
      seek(ts - info.start - 1500, true);
      shell.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    window.addEventListener("replay:goto", on);
    return () => window.removeEventListener("replay:goto", on);
  }, [info, seek]);

  const base = Math.max(0, (info?.start ?? sessionStart) - sessionStart);
  const shown = hideClicks ? items.filter((i) => i.kind !== "click" && i.kind !== "error") : items;
  let current = -1;
  if (info) shown.forEach((it, i) => { if (it.t - info.start <= now + 300) current = i; });
  // The step playing now stays in view in the list, unless the mouse is over the list (someone reading or scrolling it).
  useEffect(() => {
    const ol = list.current; if (!ol || current < 0 || hoverList.current || status !== "ready") return;
    const li = ol.children[current] as HTMLElement | undefined; if (!li) return;
    if (li.offsetTop < ol.scrollTop || li.offsetTop + li.offsetHeight > ol.scrollTop + ol.clientHeight - 64) ol.scrollTo({ top: Math.max(0, li.offsetTop - ol.clientHeight / 3), behavior: "smooth" });
  }, [current, status]);

  const playStep = (it: TimelineItem) => {
    if (!info) return;
    const at = it.t - info.start;
    if (at > info.total + 500) { seek(info.total, false); say("This happened after the recording ended"); return; }
    seek(at - 1200, true);
  };

  const scale = box.w ? Math.min(box.w / view.vw, box.h / view.vh, 1.5) : 0;
  const phoneShape = view.vw < 600;
  const cur = info?.pages[page];
  const inCk = !!info?.drawn && now >= info.video - 40;
  const after = info ? items.filter((i) => i.t - info.start > info.total + 500) : [];
  const ready = status === "ready";

  if (status === "none" || status === "locked" || status === "error") return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div>
        {status === "none" && <div className="card p-8 text-center text-sm"><div className="font-medium">No recording for this visit</div><div className="mt-1">{why ?? "Video starts about 1 to 3 seconds after a page is usable."}</div><div className="muted mt-2 text-xs">Visits that left within the first seconds, visits that only touched checkout, older phones with little memory, and visitors who declined tracking have the step list on the right but no video.</div></div>}
        {status === "locked" && <div className="card p-8 text-center text-sm"><div className="font-medium">Sign in to watch recordings</div><div className="muted mt-1"><a className="link" href="/signin">Sign in</a> once on this device.</div></div>}
        {status === "error" && <div className="card p-8 text-center text-sm text-[var(--bad-text)]">The recording could not be loaded. Reload the page to try again.</div>}
      </div>
      <StepList scene={scene} events={events} shown={shown} current={-1} can={false} sessionStart={sessionStart} hideClicks={hideClicks} setHideClicks={setHideClicks} list={list} hoverList={hoverList} maxH="78vh" onPlay={() => {}} onHover={() => {}} outside={() => false} />
    </div>
  );

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div ref={col} className="min-w-0">
        <div ref={shell} className={`rp ${full ? "rp-full" : ""} ${full === "page" ? "rp-cover" : ""}`} data-player>
          <div className="rp-bar">
            <div className="flex min-w-0 items-center gap-1">
              <IconBtn label="Previous page (Shift + ←)" disabled={!ready || page <= 0} onClick={() => gotoPage(page - 1)}><Chevron dir="left" /></IconBtn>
              <IconBtn label="Next page (Shift + →)" disabled={!ready || !info || page >= info.pages.length - 1} onClick={() => gotoPage(page + 1)}><Chevron dir="right" /></IconBtn>
              <span className="ml-1 shrink-0 font-medium">{info ? `Page ${page + 1} of ${info.pages.length}` : "Loading…"}</span>
              {inCk ? <span className="muted min-w-0 truncate">Shopify checkout, drawn from the checkout steps</span>
                : cur && <span className="muted min-w-0 truncate"><UrlText url={cur.path} /></span>}
              {!inCk && cur?.noVideo && now <= (cur.noVideoTo ?? Infinity) + 1 && <span className="rp-tag">No video</span>}
            </div>
            {info && <span className="muted hidden shrink-0 items-center gap-1.5 sm:inline-flex">{phoneShape ? <PhoneIcon /> : <ScreenIcon />}{view.vw} × {view.vh}</span>}
          </div>

          <div ref={stage} className="rp-stage" style={{ height: full ? undefined : box.h }} onClick={() => ready && toggle()}>
            <div ref={root} className={`rp-root ${phoneShape ? "rp-phone" : ""}`}
              style={{ width: view.vw, height: view.vh, transform: `scale(${scale})`, ["--rp-inv" as string]: Math.min(2.5, Math.max(1, 1 / (scale || 1))), left: Math.round((box.w - view.vw * scale) / 2), top: Math.round((box.h - view.vh * scale) / 2), visibility: ready && scale ? "visible" : "hidden" }} />
            {/* the last click or tap, large enough to see; over the video and in its coordinates */}
            <div className="rp-over" aria-hidden style={{ width: view.vw, height: view.vh, transform: `scale(${scale})`, ["--rp-inv" as string]: Math.min(2.5, Math.max(1, 1 / (scale || 1))), left: Math.round((box.w - view.vw * scale) / 2), top: Math.round((box.h - view.vh * scale) / 2), visibility: ready && scale ? "visible" : "hidden" }}><div ref={mark} hidden className="rp-press" /></div>
            {inCk && info && <CheckoutStage items={ckItems} at={info.start + now} />}
            {status === "loading" && <div className="rp-center"><span className="rp-spin" /><span>Loading recording…</span></div>}
            {flash && <div key={flash.k} className="rp-flash">{flash.icon === "play" ? <PlayIcon /> : <PauseIcon />}</div>}
            {toast && <div className="rp-toast" role="status">{toast}</div>}
            {ended && ready && info?.drawn && <CheckoutEnd items={ckItems} link={ckLink ?? null} onReplay={() => seek(0, true)} />}
            {ended && ready && !info?.drawn && (
              <div className="rp-end" onClick={(e) => e.stopPropagation()}>
                <div className="font-medium">End of recording</div>
                {after.some((i) => i.kind === "checkout") && <div className="muted mt-1 max-w-[300px] text-xs">They went on to Shopify checkout, which can&apos;t be recorded. The steps list shows what they did there.</div>}
                <button type="button" className="btn mt-3" onClick={() => seek(0, true)}><ReplayIcon /> Watch again</button>
              </div>
            )}
          </div>

          <Timeline info={info} bar={bar} now={now} base={base} items={items} hoverStep={hoverStep != null ? shown[hoverStep] : null} fill={fill} thumb={thumb} dragging={dragging}
            onSeek={(t, done) => {
              const r = rep.current; if (!r || !info) return;
              if (!done) { r.pause(Math.min(t, info.video)); nowRef.current = t; setNow(t); const x = `${bar.toBar(t) * 100}%`; if (fill.current) fill.current.style.width = x; if (thumb.current) thumb.current.style.left = x; if (clock.current) clock.current.textContent = clockText(base + t); }
              else seek(t, done === "play");
            }} wasPlaying={() => playingRef.current} />

          <div className="rp-controls" style={askPad && !full ? { paddingRight: askPad } : undefined}>
            <IconBtn label={playing ? "Pause (Space)" : "Play (Space)"} disabled={!ready} onClick={toggle} big>{playing ? <PauseIcon /> : ended ? <ReplayIcon /> : <PlayIcon />}</IconBtn>
            <IconBtn label="Back 10 seconds (←: 5 s)" disabled={!ready} onClick={() => jump(-10_000)}><SkipIcon back n="10" /></IconBtn>
            <IconBtn label="Forward 15 seconds (→: 5 s)" disabled={!ready} onClick={() => jump(15_000)}><SkipIcon n="15" /></IconBtn>
            <span className="rp-time"><span ref={clock}>{clockText(base + now)}</span><span className="muted"> / {clockText(base + (info?.total ?? 0))}</span></span>
            <span className="flex-1" />
            <button type="button" className={`rp-chip ${skipIdle ? "on" : ""}`} aria-pressed={skipIdle} disabled={!ready}
              title={skipIdle ? "Skipping stretches of 10+ seconds where nothing happened. Click to watch them." : "Click to skip stretches of 10+ seconds where nothing happened"}
              onClick={() => { const v = !skipIdle; setSkipIdle(v); skipRef.current = v; savePrefs({ skip: v }); }}>
              <FastIcon /><span className="hidden sm:inline">Skip idle</span>
            </button>
            <SpeedMenu speed={speed} disabled={!ready} onPick={(s) => { if (drawn.current) drawn.current = { t: nowRef.current, wall: performance.now() }; setSpeed(s); rep.current?.setConfig({ speed: s }); savePrefs({ speed: s }); }} />
            <IconBtn label={full ? "Exit full screen (F)" : "Full screen (F)"} disabled={!ready} onClick={toggleFull}>{full ? <ShrinkIcon /> : <ExpandIcon />}</IconBtn>
          </div>
        </div>
      </div>
      <StepList scene={scene} events={events} shown={shown} current={ready ? current : -1} can={ready} sessionStart={sessionStart} hideClicks={hideClicks} setHideClicks={setHideClicks} list={list} hoverList={hoverList}
        maxH={shellH ? Math.max(shellH, 360) : "78vh"} onPlay={playStep} onHover={setHoverStep} outside={(it) => !!info && it.t - info.start > info.total + 500} />
    </div>
  );
}

/** The bar under the video: played part, idle stretches, page breaks, key moments; click or drag to move. */
function Timeline({ info, bar, now, base, items, hoverStep, fill, thumb, dragging, onSeek, wasPlaying }: {
  info: Info | null; bar: BarScale; now: number; base: number; items: TimelineItem[]; hoverStep: TimelineItem | null;
  fill: React.RefObject<HTMLDivElement>; thumb: React.RefObject<HTMLDivElement>; dragging: React.MutableRefObject<boolean>;
  onSeek: (t: number, done?: "play" | "pause") => void; wasPlaying: () => boolean;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const total = info?.total ?? 1;
  const at = (x: number) => { const r = track.current!.getBoundingClientRect(); return bar.fromBar((x - r.left) / r.width); };
  const marks = useMemo(() => (info ? items.filter((i) => MARKED.has(i.kind)).map((i) => ({ ...i, off: i.t - info.start })).filter((i) => i.off >= 0 && i.off <= total) : []), [info, items, total]);
  const pct = (t: number) => `${bar.toBar(t) * 100}%`;
  const span = (a: number, b: number) => `${(bar.toBar(b) - bar.toBar(a)) * 100}%`;
  const hoverPage = info && hover != null ? info.pages[pageIndexAt(info.pages, hover)] : null;
  const hoverIdle = info && hover != null ? info.idle.find((g) => hover >= g.from && hover <= g.to) : null;
  const hx = hover != null ? bar.toBar(hover) : 0;
  const near = hover != null ? marks.reduce<(typeof marks)[number] | null>((b, m) => (Math.abs(bar.toBar(m.off) - hx) < 0.012 && (!b || Math.abs(m.off - hover) < Math.abs(b.off - hover)) ? m : b), null) : null;
  const hs = hoverStep && info ? hoverStep.t - info.start : null;

  return (
    <div className={`rp-timeline ${info ? "" : "rp-off"}`}>
      <div ref={track} className="rp-track" role="slider" aria-label="Video position" aria-valuemin={0} aria-valuemax={Math.round(total / 1000)} aria-valuenow={Math.round(now / 1000)} aria-valuetext={clockText(base + now)}
        onPointerDown={(e) => {
          if (!info || e.button !== 0) return;
          const resume = wasPlaying(); dragging.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          let last = at(e.clientX), raf = 0;
          onSeek(last);
          const el = e.currentTarget as HTMLElement;
          const move = (m: PointerEvent) => { last = at(m.clientX); setHover(last); if (!raf) raf = requestAnimationFrame(() => { raf = 0; onSeek(last); }); };
          const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); cancelAnimationFrame(raf); dragging.current = false; onSeek(last, resume ? "play" : "pause"); };
          el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
          e.preventDefault();
        }}
        onPointerMove={(e) => { if (info && !dragging.current && e.pointerType === "mouse") setHover(at(e.clientX)); }}
        onPointerLeave={() => { if (!dragging.current) setHover(null); }}>
        <div className="rp-rail">
          {info?.drawn && <div className="rp-ckseg" style={{ left: pct(info.video), width: span(info.video, info.total) }} />}
          {info?.idle.map((g, i) => <div key={i} className="rp-idle" style={{ left: pct(g.from), width: span(g.from, g.to) }} />)}
          {info?.pages.map((p, i) => p.noVideo && <div key={`n${i}`} className="rp-novid" style={{ left: pct(p.at), width: span(p.at, Math.min(p.noVideoTo ?? total, info.pages[i + 1]?.at ?? total)) }} />)}
          <div ref={fill} className="rp-fill" style={{ width: pct(now) }} />
          {info?.pages.slice(1).map((p, i) => <div key={`p${i}`} className="rp-break" style={{ left: pct(p.at) }} />)}
        </div>
        {marks.map((m, i) => <span key={i} className="rp-mark" style={{ left: pct(m.off), background: DOT[m.kind] }} />)}
        {hs != null && hs >= 0 && hs <= total && <span className="rp-stepline" style={{ left: pct(hs) }} />}
        <div ref={thumb} className="rp-thumb" style={{ left: pct(now) }} />
        {hover != null && info && (
          <div className="rp-tip" style={{ left: `clamp(70px, ${pct(hover)}, calc(100% - 70px))` }}>
            <b>{clockText(base + hover)}</b> · {info.drawn && hover >= info.video ? "Checkout" : `Page ${pageIndexAt(info.pages, hover) + 1}`}
            <div className="rp-tip-sub">{info.drawn && hover >= info.video ? "Shopify checkout, drawn from the checkout steps" : hoverPage?.path}</div>
            {near ? <div className="rp-tip-sub" style={{ color: "inherit" }}>{near.label}</div> : hoverPage?.noVideo && hover <= (hoverPage.noVideoTo ?? total) + 1 ? <div className="rp-tip-sub">No video for this page</div> : hoverIdle ? <div className="rp-tip-sub">No activity for {spanText(hoverIdle.to - hoverIdle.from)}</div> : null}
          </div>
        )}
      </div>
    </div>
  );
}

function StepList({ scene, events, shown, current, can, sessionStart, hideClicks, setHideClicks, list, hoverList, maxH, onPlay, onHover, outside }: {
  scene: Scene; events: RecEvent[] | null; shown: TimelineItem[]; current: number; can: boolean; sessionStart: number; hideClicks: boolean; setHideClicks: (v: boolean) => void;
  list: React.RefObject<HTMLOListElement>; hoverList: React.MutableRefObject<boolean>; maxH: number | string;
  onPlay: (it: TimelineItem) => void; onHover: (i: number | null) => void; outside: (it: TimelineItem) => boolean;
}) {
  const [picked, setPicked] = useState<TimelineItem | null>(null); // the step you clicked: Replay shows under it
  const pick = (it: TimelineItem) => { setPicked(it); if (can) onPlay(it); };
  return (
    <div className="card flex min-h-0 flex-col" style={{ maxHeight: maxH }}>
      <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
        <span className="section">What they did</span>
        <label className="muted flex cursor-pointer items-center gap-1.5 text-xs"><input type="checkbox" checked={hideClicks} onChange={(e) => setHideClicks(e.target.checked)} /> Key moments only</label>
      </div>
      <ol ref={list} onMouseEnter={() => { hoverList.current = true; }} onMouseLeave={() => { hoverList.current = false; onHover(null); }} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-16 pt-1 text-sm">
        {shown.map((it, i) => {
          const out = outside(it);
          return (
            <li key={i}>
              {/* a div, not a button, so the text (page addresses, error messages) can be highlighted and copied */}
              <div role="button" tabIndex={0} onClick={() => pick(it)} onMouseEnter={() => onHover(i)}
                onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); pick(it); } }}
                title={can ? (out ? "After the video ended" : "Play from here, or replay it in the store") : "Replay it in the store"}
                className={`rp-step can ${i === current ? "now" : ""} ${out ? "opacity-60" : ""}`}>
                <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DOT[it.kind] }} />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate ${it.kind === "rage" || it.kind === "buy" ? "font-semibold" : ""} ${it.kind === "click" || it.kind === "error" ? "text-sm" : ""}`} title={it.label}>{it.label}</span>
                  {it.sub && <span className="muted block truncate text-xs" title={it.sub}>{it.sub}</span>}
                </span>
                {it.url && <UrlActions url={it.url} className="rp-step-url" />}
                <span className="muted shrink-0 text-xs tabular-nums">{clockText(it.t - sessionStart)}</span>
              </div>
              {picked === it && it.kind !== "note" && <ReplayInStore item={it} scene={scene} events={events} />}
            </li>
          );
        })}
        {!shown.length && <li className="muted px-2 py-3 text-sm">Nothing recorded for this visit.</li>}
      </ol>
    </div>
  );
}

function SpeedMenu({ speed, disabled, onPick }: { speed: number; disabled: boolean; onPick: (s: number) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" className="rp-chip rp-speed" disabled={disabled} aria-haspopup="menu" aria-expanded={open} title="Playback speed" onClick={() => setOpen(!open)}>{speed}×</button>
      {open && (
        <div className="rp-menu" role="menu">
          <div className="rp-menu-head">Speed</div>
          {SPEEDS.map((s) => <button key={s} type="button" role="menuitemradio" aria-checked={s === speed} className={s === speed ? "on" : ""} onClick={() => { onPick(s); setOpen(false); }}>{s === 1 ? "Normal" : `${s}×`}{s === speed && <CheckIcon />}</button>)}
        </div>
      )}
    </div>
  );
}

function IconBtn({ label, onClick, disabled, children, big }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode; big?: boolean }) {
  return <button type="button" className={`rp-icon ${big ? "rp-big" : ""}`} aria-label={label} title={label} disabled={disabled} onClick={(e) => { e.stopPropagation(); onClick(); }}>{children}</button>;
}

const S = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const PlayIcon = () => <svg {...S} fill="currentColor" stroke="none"><path d="M7 4.8v14.4a1 1 0 0 0 1.5.86l11.6-7.2a1 1 0 0 0 0-1.72L8.5 3.94A1 1 0 0 0 7 4.8Z" /></svg>;
const PauseIcon = () => <svg {...S} fill="currentColor" stroke="none"><rect x="6" y="4.5" width="4" height="15" rx="1.2" /><rect x="14" y="4.5" width="4" height="15" rx="1.2" /></svg>;
const ReplayIcon = () => <svg {...S}><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></svg>;
const SkipIcon = ({ back, n }: { back?: boolean; n: string }) => (
  <svg {...S} width={20} height={20}>
    {back ? <><path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5" /><path d="M4.5 3.5v4h4" /></> : <><path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5" /><path d="M19.5 3.5v4h-4" /></>}
    <text x="12" y="15.2" textAnchor="middle" fontSize="7.6" fontWeight="700" fill="currentColor" stroke="none" fontFamily="inherit">{n}</text>
  </svg>
);
const FastIcon = () => <svg {...S} width={16} height={16}><path d="m4 6 7 6-7 6V6Z" /><path d="m13 6 7 6-7 6V6Z" /></svg>;
const ExpandIcon = () => <svg {...S}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>;
const ShrinkIcon = () => <svg {...S}><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>;
const Chevron = ({ dir }: { dir: "left" | "right" }) => <svg {...S} width={16} height={16}><path d={dir === "left" ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"} /></svg>;
const CheckIcon = () => <svg {...S} width={14} height={14}><path d="m5 12 5 5 9-10" /></svg>;
const PhoneIcon = () => <svg {...S} width={14} height={14}><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18h2" /></svg>;
const ScreenIcon = () => <svg {...S} width={14} height={14}><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M9 20h6M12 16v4" /></svg>;
