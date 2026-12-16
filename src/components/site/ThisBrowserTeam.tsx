"use client";
import { useEffect, useState } from "react";
import { setStaffCookie, staffCookie } from "@/components/shell/TeamBrowser";

/** "This browser" switch: team browser (left out) or counted like a shopper. */
export function ThisBrowserTeam({ signedIn }: { signedIn: boolean }) {
  const [state, setState] = useState<"team" | "counted" | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { setState(staffCookie() === "1" ? "team" : "counted"); }, []);
  if (!state) return <div className="muted text-xs">Checking this browser…</div>;

  async function change(to: "team" | "counted") {
    setBusy(true); setMsg("");
    setStaffCookie(to === "team" ? "1" : "0");
    try {
      const r = await fetch("/api/site/internal/me", { method: to === "team" ? "POST" : "DELETE" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || "Couldn't save.");
      try { localStorage.setItem("sa_team_marked", to === "team" ? String(Date.now()) : "0"); } catch { /* ignore */ }
      setMsg(j.visits ? `${j.visits} earlier visit${j.visits === 1 ? "" : "s"} from this browser ${to === "team" ? "left out" : "counted again"}.` : "");
      setState(to);
    } catch (e) {
      setMsg((e as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{state === "team" ? "This browser is a team browser" : "This browser is counted like a shopper"}</div>
        <div className="muted text-xs">
          {state === "team"
            ? "Your visits to syruvia.com on this browser aren't recorded or counted. Every browser signed in here is a team browser automatically."
            : "Your visits to syruvia.com on this browser are recorded and counted like any shopper's (handy for testing)."}
          {msg && <> {msg}</>}
        </div>
      </div>
      {signedIn && (
        <button type="button" className="btn" disabled={busy} onClick={() => change(state === "team" ? "counted" : "team")}>
          {state === "team" ? "Count my visits" : "Leave my visits out"}
        </button>
      )}
    </div>
  );
}
