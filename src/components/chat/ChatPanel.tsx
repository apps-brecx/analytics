"use client";
// The question panel: opened from "Ask a question" in the top bar. Each
// question is sent with the page the owner is on, its filters, the text on
// screen, and any pieces of the page they picked (cards, charts, tables, rows)
// or highlighted, so "what does this mean?" and "dig into this" just work.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Select, type Option } from "../ui/Select";
import { Markdown } from "./Markdown";
import { deepDives, MAX_PICKS, textPick, type Pick } from "./pick";
import { PickMode, type Picked } from "./PickMode";

type Msg = { role: "user" | "assistant"; text: string; about?: string; failed?: boolean };
type Info = { owner: boolean; enabled: boolean; left: number; limit: number };
type Ev = { type: "text" | "status"; text: string } | { type: "done" } | { type: "error"; message: string };
type Prefs = { model: string; effort: string };

const STORE = "sa_chat_v1", OPEN = "sa_chat_open", PREFS = "sa_chat_prefs";
const WIDE = 1280, WIDTH = 420, GAP = 8; // the panel floats GAP px in from the window's edges
const STARTERS = ["Explain this page to me", "What changed compared with the previous period, and why?", "What here should I look into first?", "Can I rely on these numbers?"];
const KIND_NAME: Record<Pick["kind"], string> = { card: "Card", chart: "Chart", table: "Table", row: "Row", section: "Section", text: "Text" };

// Kept in step with MODELS and EFFORTS in app/api/chat/route.ts.
const MODEL_OPTIONS: Option[] = [
  { value: "opus", label: "Opus 5.5", hint: "Default. Fast and strong for everyday questions." },
  { value: "fable", label: "Fable 5.2", hint: "Most capable, for hard deep dives. Slower, about twice the cost." },
];
const EFFORT_OPTIONS: Option[] = [
  { value: "low", label: "Low", hint: "Quickest and cheapest. Fine for simple lookups." },
  { value: "medium", label: "Medium", hint: "Default. A good balance for most questions." },
  { value: "high", label: "High", hint: "Checks more and digs further. Slower, costs more." },
  { value: "xhigh", label: "Extra high", hint: "For tricky questions that need many lookups." },
  { value: "max", label: "Max", hint: "Most thorough. Slowest and most expensive." },
];
const DEFAULT_PREFS: Prefs = { model: "opus", effort: "medium" };

function pageSnapshot() {
  const main = document.querySelector("main") as HTMLElement | null;
  return {
    path: window.location.pathname,
    search: window.location.search,
    title: (main?.querySelector("h1")?.textContent ?? document.title).trim(),
    text: (main?.innerText ?? "").replace(/\n{3,}/g, "\n\n").slice(0, 14_000),
  };
}

export function ChatPanel() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [picked, setPicked] = useState<Pick[]>([]);
  const [picking, setPicking] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [info, setInfo] = useState<Info | null>(null);
  const [loaded, setLoaded] = useState(false);
  const els = useRef(new Map<string, HTMLElement>());
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // Restore the conversation, the model choice and whether the panel was open, so they survive moving between pages.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "[]");
      if (Array.isArray(saved)) setMsgs(saved.filter((m) => m && typeof m.text === "string").slice(-60));
      const p = JSON.parse(localStorage.getItem(PREFS) ?? "{}");
      setPrefs({
        model: MODEL_OPTIONS.some((o) => o.value === p.model) ? p.model : DEFAULT_PREFS.model,
        effort: EFFORT_OPTIONS.some((o) => o.value === p.effort) ? p.effort : DEFAULT_PREFS.effort,
      });
      setOpen(localStorage.getItem(OPEN) === "1");
    } catch { /* storage unavailable: start empty */ }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded || busy) return;
    try {
      localStorage.setItem(STORE, JSON.stringify(msgs.slice(-60)));
      localStorage.setItem(OPEN, open ? "1" : "0");
      localStorage.setItem(PREFS, JSON.stringify(prefs));
    } catch { /* ignore */ }
  }, [msgs, open, prefs, loaded, busy]);

  useEffect(() => {
    if (!open) return;
    fetch("/api/chat").then((r) => r.json()).then(setInfo).catch(() => {});
    box.current?.focus();
  }, [open]);

  // The "Ask a question" button in the top bar (components/shell/AskButton) opens the panel.
  useEffect(() => {
    // "ask:pick" opens it straight into pick mode.
    const show = () => setOpen(true);
    const pick = () => { setOpen(true); setPicking(true); };
    window.addEventListener("ask:open", show);
    window.addEventListener("ask:pick", pick);
    return () => { window.removeEventListener("ask:open", show); window.removeEventListener("ask:pick", pick); };
  }, []);

  // On wide screens the page moves over instead of being covered.
  useEffect(() => {
    const apply = () => { setNarrow(window.innerWidth < WIDE); document.body.style.paddingRight = open && window.innerWidth >= WIDE ? `${WIDTH + GAP}px` : ""; };
    apply();
    window.addEventListener("resize", apply);
    return () => { window.removeEventListener("resize", apply); document.body.style.paddingRight = ""; };
  }, [open]);

  // Text the owner highlights on the page (not inside the panel) becomes one more picked piece.
  useEffect(() => {
    const onSel = () => {
      const s = window.getSelection();
      const text = s?.toString().trim() ?? "";
      if (!text || !s?.anchorNode) return;
      const el = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode.parentElement;
      if (!el?.closest("main") || el.closest("[data-ask-ui]")) return;
      setPicked((cur) => {
        const rest = cur.filter((p) => p.id !== "text");
        return rest.length >= MAX_PICKS ? cur : [...rest, textPick(text)];
      });
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, []);
  // Picks belong to the page they came from.
  useEffect(() => { setPicked([]); setPicking(false); els.current.clear(); }, [path]);

  const addPick = useCallback((p: Pick, el: HTMLElement) => {
    els.current.set(p.id, el);
    setPicked((cur) => (cur.length >= MAX_PICKS ? cur : [...cur, p]));
  }, []);
  const removePick = useCallback((id: string) => {
    els.current.delete(id);
    setPicked((cur) => cur.filter((p) => p.id !== id));
  }, []);
  const donePicking = useCallback(() => { setPicking(false); box.current?.focus(); }, []);
  const pickedEls: Picked[] = picked.flatMap((p) => { const el = els.current.get(p.id); return el ? [{ id: p.id, el }] : []; });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && open && !busy && !picking) setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, picking]);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [msgs, status, open]);

  const send = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    const items = picked;
    const about = items.map((p) => p.label).join("; ");
    const history = msgs.filter((m) => !m.failed);
    setMsgs([...msgs, { role: "user", text, ...(about ? { about } : {}) }, { role: "assistant", text: "" }]);
    setInput(""); setPicked([]); els.current.clear(); setPicking(false); setBusy(true); setStatus(items.length ? "Looking at what you picked" : "Reading the page");
    const patch = (fn: (m: Msg) => Msg) => setMsgs((cur) => cur.map((m, i) => (i === cur.length - 1 ? fn(m) : m)));
    const fail = (message: string) => patch((m) => ({ ...m, text: m.text ? `${m.text}\n\n${message}` : message, failed: true }));
    const ctl = (abort.current = new AbortController());
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "content-type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({
          // Earlier questions keep a note of what they were about, so follow-ups make sense.
          messages: [...history.map(({ role, text: t, about: a }) => ({ role, text: role === "user" && a ? `(About: ${a})\n${t}` : t })), { role: "user", text }],
          page: { ...pageSnapshot(), picked: items.map(({ kind, label, text: t }) => ({ kind, label, text: t })) },
          model: prefs.model,
          effort: prefs.effort,
        }),
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        if (j.error === "owner" || j.error === "no_key") setInfo((cur) => ({ owner: j.error !== "owner", enabled: j.error !== "no_key", left: cur?.left ?? 0, limit: cur?.limit ?? 0 }));
        fail(j.message ?? "Something went wrong. Try again.");
        return;
      }
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line) as Ev;
          if (ev.type === "text") { setStatus(""); patch((m) => ({ ...m, text: m.text + ev.text })); }
          else if (ev.type === "status") setStatus(ev.text);
          else if (ev.type === "error") fail(ev.message);
        }
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") patch((m) => ({ ...m, text: m.text ? `${m.text}\n\n(Stopped.)` : "Stopped.", failed: !m.text }));
      else fail("The connection dropped. Try again.");
    } finally {
      setBusy(false); setStatus(""); abort.current = null;
      fetch("/api/chat").then((r) => r.json()).then(setInfo).catch(() => {});
    }
  }, [busy, msgs, picked, prefs]);

  const blocked = info && (!info.owner || !info.enabled);
  const dives = !busy && !blocked && !input.trim() ? deepDives(picked) : [];

  if (!open) return null;

  return (
    <>
      {picking && <PickMode picked={pickedEls} count={picked.length} onPick={addPick} onUnpick={removePick} onDone={donePicking} bar={narrow} />}
      {/* On narrow screens the panel steps aside while picking, so the page can be clicked. */}
      <aside data-ask-ui role="complementary" aria-label="Ask about this page" style={{ width: `min(100vw, ${WIDTH}px)` }}
        className={`ask-panel fixed z-50 ${picking && narrow ? "hidden" : "flex"} flex-col overflow-hidden border border-[var(--border-strong)] bg-[var(--surface-1)] shadow-[var(--shadow-pop)]`}>
        <header className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5">
          <h2 className="text-[13px] font-semibold">Ask about this page</h2>
          <div className="flex items-center gap-1">
            {msgs.length > 0 && <button type="button" disabled={busy} onClick={() => setMsgs([])} className="btn btn-sm disabled:opacity-50">New chat</button>}
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="btn btn-sm">Close</button>
          </div>
        </header>

        <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm">
          {info && !info.owner && (
            <Notice title="This browser can't ask questions yet">
              Questions cost money on the store&apos;s Claude account, so only the owner&apos;s browser can ask. Enter the owner code on the <Link href="/connections" className="underline">Connections page</Link> to use it here.
            </Notice>
          )}
          {info?.owner && !info.enabled && <KeyForm onSaved={setInfo} />}
          {msgs.length === 0 && !blocked && (
            <div className="space-y-3">
              <p className="muted">Questions are answered from this page and the data behind it. To ask about one number, chart, table or row, use <span className="font-medium text-[var(--text-primary)]">Pick something on the page</span> below.</p>
              <div className="flex flex-col items-stretch gap-1">
                {STARTERS.map((s) => <button key={s} type="button" onClick={() => send(s)} className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 text-left text-[13px] hover:bg-[var(--surface-2)]">{s}</button>)}
              </div>
            </div>
          )}
          {msgs.map((m, i) => m.role === "user" ? (
            <div key={i} className="flex flex-col items-end gap-1">
              {m.about && <div className="muted max-w-[85%] truncate text-xs">About: {m.about}</div>}
              <div className="max-w-[85%] whitespace-pre-wrap rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">{m.text}</div>
            </div>
          ) : (
            <div key={i} className={m.failed ? "text-[var(--bad-text)]" : ""}>
              {m.text && <Markdown text={m.text} />}
              {busy && i === msgs.length - 1 && <div className="muted mt-2 flex items-center gap-2 text-xs" aria-live="polite"><Dots /> {status || (m.text ? "" : "Working")}</div>}
            </div>
          ))}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="space-y-2 border-t border-[var(--border)] p-3">
          {picking ? (
            <div role="status" className="flex items-center gap-2 rounded-[var(--radius-lg)] border border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_6%,transparent)] px-3 py-2 text-[13px]">
              <Crosshair />
              <span className="min-w-0 flex-1">{picked.length ? `${picked.length} picked. Click more on the page, or finish.` : "Click a card, chart, table or row on the page."}</span>
              <button type="button" onClick={donePicking} className="btn btn-sm">{picked.length ? "Done" : "Cancel"}</button>
            </div>
          ) : picked.length === 0 ? (
            <button type="button" onClick={() => setPicking(true)} disabled={Boolean(blocked) || busy}
              className="flex w-full items-center gap-2.5 rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-3 py-2 text-left hover:border-[var(--accent)] hover:bg-[var(--surface-2)] disabled:opacity-50">
              <span className="text-[var(--accent)]"><Crosshair /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">Pick something on the page</span>
                <span className="muted block text-xs">Click a number, chart, table or row to ask about it</span>
              </span>
            </button>
          ) : null}
          {picked.length > 0 && (
            <div className="space-y-2">
              <ul className="flex flex-wrap items-center gap-1.5" aria-label="Picked from the page">
                {picked.map((p) => (
                  <li key={p.id} className="flex max-w-full items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] py-0.5 pl-2 pr-0.5 text-xs">
                    <span className="muted shrink-0">{KIND_NAME[p.kind]}</span>
                    <span className="min-w-0 truncate font-medium">{p.label}</span>
                    <button type="button" onClick={() => removePick(p.id)} aria-label={`Remove ${p.label}`} className="muted rounded-[var(--radius-sm)] px-1 leading-none hover:bg-[var(--grid)]">×</button>
                  </li>
                ))}
                {!picking && picked.length < MAX_PICKS && <li><button type="button" onClick={() => setPicking(true)} className="link text-xs">+ Pick more</button></li>}
              </ul>
              {dives.length > 0 && (
                <div className="flex flex-col items-stretch gap-1" aria-label="Suggested questions">
                  {dives.map((q) => <button key={q} type="button" onClick={() => send(q)} className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-1.5 text-left text-[13px] hover:border-[var(--accent)] hover:bg-[var(--surface-2)]">{q}</button>)}
                </div>
              )}
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea ref={box} value={input} rows={Math.min(6, Math.max(1, input.split("\n").length))} maxLength={4000} disabled={Boolean(blocked)}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); } }}
              placeholder={picked.length ? "Ask about what you picked…" : "Ask about this page or any number…"} aria-label="Your question"
              className="input min-w-0 flex-1 resize-none py-1.5 outline-none focus:border-[var(--accent)] disabled:opacity-50" />
            {busy
              ? <button type="button" onClick={() => abort.current?.abort()} className="btn">Stop</button>
              : <button type="submit" disabled={!input.trim() || Boolean(blocked)} className="btn btn-primary disabled:opacity-50">Send</button>}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <Select ariaLabel="Claude model" prefix="Model" options={MODEL_OPTIONS} value={prefs.model} onChange={(model) => setPrefs((p) => ({ ...p, model }))} disabled={busy} wide className="ui-sm" />
            <Select ariaLabel="Effort" prefix="Effort" options={EFFORT_OPTIONS} value={prefs.effort} onChange={(effort) => setPrefs((p) => ({ ...p, effort }))} disabled={busy} wide className="ui-sm" />
          </div>
          <p className="muted text-[11px]">Reads this dashboard&apos;s data and can&apos;t change anything. No customer names or contact details are stored or sent.{info && info.enabled && info.owner && info.left <= 20 ? ` ${info.left} questions left today.` : ""}</p>
        </form>
      </aside>
    </>
  );
}

/** The one setup step: paste a Claude API key. It is checked, saved encrypted, and never shown again. */
function KeyForm({ onSaved }: { onSaved: (i: Info) => void }) {
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setErr("");
    try {
      const r = await fetch("/api/chat", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) onSaved(j); else setErr(j.message ?? "Could not save the key. Try again.");
    } catch { setErr("Could not save the key. Try again."); }
    setSaving(false);
  };
  return (
    <form onSubmit={save} className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-2)] p-3">
      <div className="font-medium">One step left: a Claude API key</div>
      <p className="muted text-[13px]">Answers come from Claude, which is billed by use on your own Claude account. Create a key in the <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener" className="underline">Claude Console</a>, paste it here, and you can start asking.</p>
      <div className="flex gap-2">
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-..." autoComplete="off" spellCheck={false} aria-label="Claude API key" className="input min-w-0 flex-1" />
        <button type="submit" disabled={saving || !key.trim()} className="btn btn-primary disabled:opacity-50">{saving ? "Checking…" : "Save"}</button>
      </div>
      {err && <p role="alert" className="text-[13px] text-[var(--bad-text)]">{err}</p>}
    </form>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-2)] p-3">
      <div className="font-medium">{title}</div>
      <p className="muted mt-1 text-[13px]">{children}</p>
    </div>
  );
}

function Crosshair() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="12" r="7" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
    </svg>
  );
}

function Dots() {
  return (
    <span className="inline-flex gap-1" aria-hidden>
      {[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--text-secondary)]" style={{ animationDelay: `${d}ms` }} />)}
    </span>
  );
}
