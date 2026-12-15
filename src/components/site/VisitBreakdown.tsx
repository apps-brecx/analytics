"use client";
// The visit breakdown card on a recording's page: why the visit is worth a look, the button that
// runs the breakdown, and the finished breakdown. Times in it jump the video to that moment.
import { useEffect, useRef, useState } from "react";
import { InfoTip } from "@/components/ui/InfoTip";
import { NavIcon } from "@/components/shell/NavIcon";
import type { VisitReportT } from "@/lib/site/analysis";

export type BreakdownData = { status: "running" | "done" | "failed"; createdAt: string; report: VisitReportT | null; costUsd: number | null; error: string | null; requestedBy: string | null; speed: string | null };
type Props = { sessionId: string; sessionStart: number; initial: BreakdownData | null; reasons: { label: string; why: string }[]; recorded: boolean; canRun: boolean; enabled: boolean };

const SEV: Record<string, { color: string; label: string }> = {
  high: { color: "var(--st-critical)", label: "Likely cost the sale" },
  medium: { color: "var(--st-serious)", label: "Got in the way" },
  low: { color: "var(--st-warn)", label: "Small" },
};
const KIND: Record<string, string> = { problem: "var(--st-critical)", good: "var(--st-good)", normal: "var(--border-strong)" };
const clock = (s: number) => { const t = Math.max(0, Math.round(s)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
const fmtDate = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const STEPS = ["Reading the recording", "Going through every click and page", "Looking at this shopper's history", "Comparing with other visits", "Writing it up"];

/** Ask the player to jump to a moment (seconds from the start of the visit). */
function jump(sessionStart: number, at: number) {
  window.dispatchEvent(new CustomEvent("replay:goto", { detail: { ts: sessionStart + at * 1000 } }));
}

function Time({ at, sessionStart, can }: { at: number; sessionStart: number; can: boolean }) {
  if (!can) return <span className="muted shrink-0 text-xs tabular-nums">{clock(at)}</span>;
  return (
    <button type="button" onClick={() => jump(sessionStart, at)} title="Play from here" className="shrink-0 rounded px-1 text-xs tabular-nums text-[var(--accent)] hover:bg-[var(--grid)] hover:underline">
      {clock(at)}
    </button>
  );
}

export function VisitBreakdown({ sessionId, sessionStart, initial, reasons, recorded, canRun, enabled }: Props) {
  const [data, setData] = useState<BreakdownData | null>(initial);
  const [busy, setBusy] = useState(initial?.status === "running");
  const [step, setStep] = useState(0);
  const [err, setErr] = useState<string | null>(null);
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

  const rep = data?.status === "done" ? data.report : null;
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
      <section className="card" aria-live="polite">
        {header}
        <div className="flex items-center gap-3 px-4 py-5 text-sm">
          <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-[var(--border)] border-t-[var(--accent)]" />
          <span>{STEPS[step]}…</span>
          <span className="muted ml-auto text-xs">Usually 20 to 60 seconds. You can leave this page; it will be here when you come back.</span>
        </div>
      </section>
    );
  }

  if (!rep) {
    return (
      <section className="card">
        {header}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5">
          <div className="min-w-0 flex-1 text-sm">
            {reasons.length ? (
              <>
                <div className="font-medium">Worth analyzing: {reasons.map((r) => r.label.toLowerCase()).join(", ")}</div>
                <div className="muted mt-0.5 text-[13px]">{reasons[0].why}</div>
              </>
            ) : (
              <div className="muted text-[13px]">Get a plain-language account of this visit: what they did, what got in their way, and what to fix.</div>
            )}
            {!recorded && <div className="muted mt-1 text-xs">No video for this visit, so the breakdown uses the step list and their history only.</div>}
          </div>
          {canRun && enabled && <button type="button" className="btn btn-primary" onClick={run}><NavIcon name="analyze" />Analyze</button>}
          {canRun && !enabled && <a className="btn" href="/connections?setup=1">Add the Claude key to analyze</a>}
          {!canRun && <a className="btn" href="/signin">Sign in to analyze</a>}
        </div>
        {(err || data?.status === "failed") && <div className="border-t border-[var(--border)] px-4 py-2 text-sm text-[var(--bad-text)]">{err ?? data?.error ?? "The breakdown failed. Try again."}</div>}
      </section>
    );
  }

  const can = recorded;
  return (
    <section className="card">
      {header}
      <div className="px-4 pb-4 pt-3">
        <p className="text-[15px] font-semibold leading-snug">{rep.headline}</p>
        <p className="mt-1 text-sm leading-relaxed">{rep.verdict}{rep.confidence !== "high" && <span className="muted"> {rep.confidence === "medium" ? "Fairly sure." : "A best guess."}</span>}</p>

        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div>
            <h3 className="muted mb-1.5 text-xs font-semibold uppercase tracking-wide">What went wrong</h3>
            {rep.problems.length ? (
              <ol className="space-y-3">
                {rep.problems.map((p, i) => (
                  <li key={i} className="flex gap-2.5">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: SEV[p.severity]?.color }} title={SEV[p.severity]?.label} />
                    <div className="min-w-0 text-sm">
                      <div className="flex items-baseline gap-2"><span className="font-medium">{p.title}</span>{p.at != null && <Time at={p.at} sessionStart={sessionStart} can={can} />}</div>
                      <div className="mt-0.5 leading-relaxed">{p.detail}</div>
                      <div className="mt-1 leading-relaxed"><span className="font-medium">Fix: </span>{p.fix}</div>
                      {p.others && <div className="muted mt-0.5 text-xs">{p.others}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            ) : <p className="text-sm">Nothing went wrong on the store&apos;s side in this visit.</p>}
            {rep.wentWell.length > 0 && (
              <>
                <h3 className="muted mb-1 mt-4 text-xs font-semibold uppercase tracking-wide">What worked</h3>
                <ul className="list-disc space-y-0.5 pl-5 text-sm">{rep.wentWell.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </>
            )}
          </div>
          <div>
            <h3 className="muted mb-1.5 text-xs font-semibold uppercase tracking-wide">How the visit went{can && <span className="ml-1 font-normal normal-case tracking-normal">· click a time to watch</span>}</h3>
            <ol className="relative space-y-1.5 border-l border-[var(--border)] pl-3.5">
              {rep.moments.map((m, i) => (
                <li key={i} className="relative flex items-start gap-2 text-sm">
                  <span className="absolute -left-[19.5px] top-[7px] h-2 w-2 rounded-full ring-2 ring-[var(--surface-1)]" style={{ background: KIND[m.kind] }} />
                  <Time at={m.at} sessionStart={sessionStart} can={can} />
                  <span className={`min-w-0 leading-relaxed ${m.kind === "problem" ? "font-medium" : ""}`}>{m.text}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="mt-4 grid gap-4 border-t border-[var(--border)] pt-3 text-sm md:grid-cols-3">
          <div><div className="muted text-xs font-semibold uppercase tracking-wide">Who this was</div><div className="mt-0.5 leading-relaxed">{rep.shopper}</div></div>
          <div><div className="muted text-xs font-semibold uppercase tracking-wide">What they wanted</div><div className="mt-0.5 leading-relaxed">{rep.intent}</div></div>
          <div><div className="muted text-xs font-semibold uppercase tracking-wide">What to do</div><ol className="mt-0.5 list-decimal space-y-0.5 pl-4 leading-relaxed">{rep.nextSteps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
        </div>
        {rep.blindSpots && <p className="muted mt-3 text-xs">Not visible to us: {rep.blindSpots}</p>}
      </div>
    </section>
  );
}
