"use client";
// "Analyze together": one breakdown across several picked recordings. Opens its page, which fills in when done.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { NavIcon } from "@/components/shell/NavIcon";
import { markNav } from "@/components/shell/RouteBusy";

export const GROUP_MAX = 20; // same as lib/site/group-analysis (kept here so the browser bundle needs no server code)

export function AnalyzeTogether({ ids, listId, onStarted, className = "btn" }: { ids: string[]; listId?: string; onStarted?: () => void; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const few = ids.length < 2, many = ids.length > GROUP_MAX;
  const cents = Math.round((0.06 + 0.012 * Math.min(ids.length, GROUP_MAX)) * 100);
  const title = few ? "Pick at least 2 recordings" : many ? `Pick up to ${GROUP_MAX} recordings at a time` : `One breakdown across these ${ids.length} visits: common reasons people left and what to fix first. About ${cents}¢.`;
  async function go() {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/site/analyze-group", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids, listId }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.id) { setErr(j.message ?? "Something went wrong. Try again."); setBusy(false); return; }
      onStarted?.();
      markNav(); router.push(`/site/analyses/${j.id}`);
    } catch { setErr("Could not reach the dashboard. Try again."); setBusy(false); }
  }
  return (
    <>
      <button type="button" className={className} onClick={go} disabled={busy || few || many} title={err ?? title} aria-describedby={err ? "analyze-together-err" : undefined}>
        <NavIcon name="analyze" />{busy ? "Starting…" : <>Analyze<span className="hidden sm:inline"> together</span></>}
      </button>
      {err && <span id="analyze-together-err" role="alert" className="text-xs text-[var(--bad-text)]">{err}</span>}
    </>
  );
}
