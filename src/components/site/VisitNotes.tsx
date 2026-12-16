"use client";
// Notes on a recorded visit. A note can be tied to the moment playing in the video; its time jumps the video there,
// and it shows in the step list at that moment.
import { useState } from "react";
import { useRouter } from "next/navigation";

type Note = { id: string; text: string; at: string | null; author: string | null; createdAt: string };
const clock = (ms: number) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
const when = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const videoAt = () => (window as unknown as { __saReplayAt?: number }).__saReplayAt ?? null;

export function VisitNotes({ sessionId, initial, sessionStart }: { sessionId: string; initial: Note[]; sessionStart: number }) {
  const [notes, setNotes] = useState(initial);
  const [text, setText] = useState("");
  const [atMoment, setAtMoment] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();

  async function add() {
    if (!text.trim() || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await fetch(`/api/site/notes/${sessionId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, at: atMoment ? videoAt() : null }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.message ?? "Could not save the note."); return; }
      setNotes((n) => [...n, j.note]); setText(""); router.refresh();
    } catch { setErr("Could not reach the dashboard. Try again."); } finally { setBusy(false); }
  }
  async function remove(id: string) {
    setNotes((n) => n.filter((x) => x.id !== id));
    await fetch(`/api/site/notes/${sessionId}?note=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
    router.refresh();
  }

  return (
    <section className="card">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-2.5"><h2 className="section">Notes</h2>{notes.length > 0 && <span className="muted text-xs">{notes.length}</span>}</div>
      {notes.length > 0 && (
        <ul className="divide-y divide-[var(--border)]">
          {notes.map((n) => (
            <li key={n.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
              {n.at ? (
                <button type="button" className="muted shrink-0 text-xs tabular-nums hover:text-[var(--accent)] hover:underline" title="Play from here"
                  onClick={() => window.dispatchEvent(new CustomEvent("replay:goto", { detail: { ts: new Date(n.at!).getTime() + 1500 } }))}>{clock(new Date(n.at).getTime() - sessionStart)}</button>
              ) : <span className="muted shrink-0 text-xs">·</span>}
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{n.text}</span>
              <span className="muted shrink-0 text-xs">{n.author ? `${n.author} · ` : ""}{when(n.createdAt)}</span>
              <button type="button" className="muted shrink-0 text-xs hover:text-[var(--bad-text)]" onClick={() => remove(n.id)} aria-label="Delete note">Delete</button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2 px-4 py-3">
        <textarea className="input min-h-[38px] min-w-[260px] flex-1" rows={1} placeholder="Add a note about this visit…" value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add(); }} />
        <label className="muted flex items-center gap-1 text-xs"><input type="checkbox" checked={atMoment} onChange={(e) => setAtMoment(e.target.checked)} /> At the moment playing</label>
        <button type="button" className="btn btn-primary" disabled={!text.trim() || busy} onClick={add}>{busy ? "Saving…" : "Add note"}</button>
        {err && <span className="w-full text-sm text-[var(--bad-text)]">{err}</span>}
      </div>
    </section>
  );
}
