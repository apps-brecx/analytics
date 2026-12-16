"use client";
// The visit breakdown card on a recording's page: why the visit is worth a look, the button that
// runs the breakdown, and the finished breakdown. Times in it jump the video to that moment.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { InfoTip } from "@/components/ui/InfoTip";
import { NavIcon } from "@/components/shell/NavIcon";
import type { VisitReportT } from "@/lib/site/analysis";

export type BreakdownData = { status: "running" | "done" | "failed"; createdAt: string; report: VisitReportT | null; costUsd: number | null; error: string | null; requestedBy: string | null; speed: string | null };
type Props = { sessionId: string; sessionStart: number; initial: BreakdownData | null; reasons: { label: string; why: string }[]; recorded: boolean; canRun: boolean; enabled: boolean };

const KIND: Record<string, string> = { problem: "var(--st-critical)", good: "var(--st-good)", note: "var(--border-strong)" };
const clock = (s: number) => { const t = Math.max(0, Math.round(s)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
const fmtDate = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const CLAMP = 150;
const STEPS = ["Reading the recording", "Going through every click and page", "Looking at this shopper's history", "Comparing with other visits", "Writing it up"];

/** Ask the player to jump to a moment (seconds from the start of the visit). */
function jump(sessionStart: number, at: number) {
  window.dispatchEvent(new CustomEvent("replay:goto", { detail: { ts: sessionStart + at * 1000 } }));
}

function Time({ at, sessionStart, can }: { at: number; sessionStart: number; can: boolean }) {
  if (!can) return <span className="muted shrink-0 text-xs tabular-nums">{clock(at)}</span>;
  return (
    <button type="button" onClick={() => jump(sessionStart, at)} title="Play from here" className="muted shrink-0 rounded px-0.5 text-xs tabular-nums hover:text-[var(--accent)] hover:underline">
      {clock(at)}
    </button>
  );
}

export function VisitBreakdown({ sessionId, sessionStart, initial, reasons, recorded, canRun, enabled }: Props) {
  const [data, setData] = useState<BreakdownData | null>(initial);
  const [busy, setBusy] = useState(initial?.status === "running");
  const [step, setStep] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // While a run is going, show what it is doing, and pick up the result if it was started elsewhere.
  useEffect(() => {
    if (!busy) return;
    setStep(0);
    const tick = setInterval(() => setStep((s) => Math.min(STEPS.length - 1, s + 1)), 7000);
    timer.current = setInterval(async () => {
      try {
        const r = await fetch(`/api/site/analyze/${sessionId}`, { cache: "no-store" });
        const j = await r.json();
        if (j.analysis && j.analysis.status !== "running") { setData(j.analysis); setBusy(false); }
      } catch { /* keep waiting */ }
    }, 5000);
    return () => { clearInterval(tick); if (timer.current) clearInterval(timer.current); };
  }, [busy, sessionId]);

  // The "Analyze" button in the page header (next to the video) starts a run here.
  const runRef = useRef<() => void>(() => {});
  useEffect(() => {
    const on = () => {
      document.getElementById("visit-breakdown")?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (canRun && enabled && !busy && data?.status !== "done") runRef.current();
    };
    window.addEventListener("breakdown:run", on);
    return () => window.removeEventListener("breakdown:run", on);
  }, [canRun, enabled, busy, data?.status]);

  async function run() {
    setErr(null); setBusy(true);
    try {
      const r = await fetch(`/api/site/analyze/${sessionId}`, { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (r.status === 202) return; // already running: the poll above picks it up
      if (!r.ok) { setErr(j.message ?? "Something went wrong. Try again."); setBusy(false); return; }
      setData(j.analysis); setBusy(false);
    } catch { setErr("Could not reach the dashboard. Try again."); setBusy(false); }
  }

  runRef.current = run;
  const rep = data?.status === "done" ? data.report : null;
  // A finished breakdown sits above the video, so it shows its first lines and opens fully on request.
  useLayoutEffect(() => { const el = body.current; setLong(Boolean(el && el.scrollHeight > CLAMP + 24)); }, [rep]);
  const header = (
    <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-2.5">
      <h2 className="section">Visit breakdown</h2>
      <InfoTip term="visitBreakdown" />
      {rep && data && <span className="muted ml-auto text-xs">{fmtDate(data.createdAt)}{data.requestedBy ? ` · ${data.requestedBy}` : ""}{data.costUsd != null ? ` · ${data.costUsd < 0.01 ? "<1¢" : `${Math.round(data.costUsd * 100)}¢`}` : ""}
        {canRun && enabled && !busy && <> · <button type="button" className="underline hover:text-[var(--text-primary)]" onClick={run}>Run again</button></>}</span>}
    </div>
  );

  if (busy) {
    return (
      <section id="visit-breakdown" className="card scroll-mt-4" aria-live="polite">
        {header}
        <div className="flex items-center gap-3 px-4 py-5 text-sm">
          <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[var(--border)] border-t-[var(--accent)]" />
          <span>{STEPS[step]}…</span>
          <span className="muted ml-auto text-xs">Usually 30 to 90 seconds. You can leave this page; it will be here when you come back.</span>
        </div>
      </section>
    );
  }

  if (!rep) {
    return (
      <section id="visit-breakdown" className="card scroll-mt-4">
        {header}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5">
          <div className="min-w-0 flex-1 text-sm">
            {reasons.length ? (
              <>
                <div className="font-medium">Worth analyzing: {reasons.map((r) => r.label.toLowerCase()).join(", ")}</div>
                <div className="muted mt-0.5 text-[13px]">{reasons[0].why}</div>
              </>
            ) : (
              <div className="muted text-[13px]">{canRun && enabled ? "Press Analyze (top right) for" : "Get"} a plain-language account of this visit: what they did, what got in their way, and what to fix.</div>
            )}
            {!recorded && <div className="muted mt-1 text-xs">No video for this visit, so the breakdown uses the step list and their history only.</div>}
          </div>
          {canRun && !enabled && <a className="btn" href="/connections?setup=1">Add the Claude key to analyze</a>}
          {!canRun && <a className="btn" href="/signin">Sign in to analyze</a>}
        </div>
        {(err || data?.status === "failed") && <div className="border-t border-[var(--border)] px-4 py-2 text-sm text-[var(--bad-text)]">{err ?? data?.error ?? "The breakdown failed. Try again."}</div>}
      </section>
    );
  }

  const can = recorded;
  return (
    <section id="visit-breakdown" className="card scroll-mt-4">
      {header}
      <div ref={body} className="relative max-w-[75ch] overflow-hidden px-4 pb-4 pt-3 text-sm leading-relaxed" style={long && !all ? { maxHeight: CLAMP } : undefined}>
        <div className="space-y-2 text-[14.5px] leading-relaxed">{rep.story.split(/\n\s*\n/).map((para, i) => <p key={i}>{para}</p>)}</div>
        {rep.points.length > 0 && (
          <>
            <h3 className="muted mb-1.5 mt-4 text-xs font-semibold">Key points</h3>
            <ul className="space-y-2">
              {rep.points.map((p, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: KIND[p.kind] ?? KIND.note }} />
                  <span className="min-w-0">{p.text}{p.at != null && <> <Time at={p.at} sessionStart={sessionStart} can={can} /></>}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {rep.fix && (
          <>
            <h3 className="muted mb-1 mt-4 text-xs font-semibold">What to do</h3>
            <p>{rep.fix}</p>
          </>
        )}
        {long && !all && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[var(--surface-1)] to-transparent" />}
      </div>
      {long && <div className="border-t border-[var(--border)] px-4 py-1.5"><button type="button" className="text-sm text-[var(--accent)] hover:underline" onClick={() => setAll((a) => !a)}>{all ? "Show less" : "Read the whole breakdown"}</button></div>}
    </section>
  );
}

/** The Analyze button in the visit page's header, so it is always in view next to the video. */
export function BreakdownButton({ ready }: { ready: boolean }) {
  return (
    <button type="button" className={`btn ${ready ? "" : "btn-primary"}`} title={ready ? "Go to the breakdown" : "Write a plain-language breakdown of this visit"} onClick={() => window.dispatchEvent(new Event("breakdown:run"))}>
      <NavIcon name="analyze" />Analyze
    </button>
  );
}
