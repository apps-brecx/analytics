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

// Choices saved before the Fast option existed are under the old key; only a picked Fable carries over from there.
const STORE = "sa_chat_v1", OPEN = "sa_chat_open", PREFS = "sa_chat_prefs2", OLD_PREFS = "sa_chat_prefs";
const WIDTH = 400; // the chat window floats over the page from the bottom-right corner; nothing on the page moves
const STARTERS = ["Explain this page to me", "What changed compared with the previous period, and why?", "What here should I look into first?", "Can I rely on these numbers?"];
const KIND_NAME: Record<Pick["kind"], string> = { card: "Card", chart: "Chart", table: "Table", row: "Row", section: "Section", text: "Text" };

// Kept in step with MODELS, EFFORTS and SPEEDS in lib/chat/run.ts. "fast" is Opus 5.5 in fast mode.
const MODEL_OPTIONS: Option[] = [
  { value: "fast", label: "Opus 5.5 Fast", hint: "Default. Same model, writes up to 2.5x faster. Twice the cost." },
  { value: "opus", label: "Opus 5.5", hint: "Standard speed, half the cost of Fast." },
  { value: "fable", label: "Fable 5.2", hint: "Most capable, for hard deep dives. Slowest, about twice the cost of Opus 5.5." },
];
const asSent = (model: string) => (model === "fast" ? { model: "opus", speed: "fast" } : { model, speed: "standard" });
const EFFORT_OPTIONS: Option[] = [
  { value: "low", label: "Low", hint: "Quickest and cheapest. Fine for simple lookups." },
  { value: "medium", label: "Medium", hint: "Default. A good balance for most questions." },
  { value: "high", label: "High", hint: "Checks more and digs further. Slower, costs more." },
  { value: "xhigh", label: "Extra high", hint: "For tricky questions that need many lookups." },
  { value: "max", label: "Max", hint: "Most thorough. Slowest and most expensive." },
];
const DEFAULT_PREFS: Prefs = { model: "fast", effort: "medium" };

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
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [info, setInfo] = useState<Info | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pageName, setPageName] = useState("");
  const els = useRef(new Map<string, HTMLElement>());
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // Restore the conversation, the model choice and whether the panel was open, so they survive moving between pages.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "[]");
      if (Array.isArray(saved)) setMsgs(saved.filter((m) => m && typeof m.text === "string").slice(-60));
      const now = localStorage.getItem(PREFS), old = JSON.parse(localStorage.getItem(OLD_PREFS) ?? "{}");
      const p = now ? JSON.parse(now) : { effort: old.effort, model: old.model === "fable" ? "fable" : undefined };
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
  // The header names the page being asked about.
  useEffect(() => { if (open) setPageName(document.querySelector("main h1")?.textContent?.trim() ?? ""); }, [open, path]);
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
          ...asSent(prefs.model),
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

  // The round button in the bottom-right corner opens and closes the chat window.
  const launcher = (
    <button type="button" data-ask-ui onClick={() => (open && !picking ? setOpen(false) : picking ? donePicking() : setOpen(true))}
      className={`ask-launch ${open && !picking ? "open" : ""}`} aria-expanded={open && !picking} aria-label={open && !picking ? "Close the question window" : "Ask a question"}>
      {open && !picking
        ? <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 6l4 4 4-4" /></svg>
        : <ChatIcon />}
      <span>{open && !picking ? "Close" : "Ask"}</span>
    </button>
  );
  if (path === "/signin") return null; // nothing to ask about before signing in
  if (!open) return launcher;

  const pickBtn = (
    <button type="button" onClick={() => setPicking(true)} disabled={Boolean(blocked) || busy || picked.length >= MAX_PICKS} className="ask-icon" title="Pick a number, chart, table or row on the page" aria-label="Pick something on the page">
      <Crosshair />
    </button>
  );

  const picksBlock = picked.length > 0 && (
            <div className="space-y-2.5">
              <div>
                <div className="ask-label">Asking about</div>
                <ul className="flex flex-wrap items-center gap-1.5" aria-label="Picked from the page">
                  {picked.map((p) => (
                    <li key={p.id} className="ask-chip">
                      <span className="muted shrink-0">{KIND_NAME[p.kind]}</span>
                      <span className="min-w-0 truncate font-medium">{p.label}</span>
                      <button type="button" onClick={() => removePick(p.id)} aria-label={`Remove ${p.label}`}>×</button>
                    </li>
                  ))}
                  {!picking && picked.length < MAX_PICKS && <li><button type="button" onClick={() => setPicking(true)} className="ask-more">+ Pick more</button></li>}
                </ul>
              </div>
              {dives.length > 0 && (
                <div>
                  <div className="ask-label">Suggested questions</div>
                  <div className="ask-list" aria-label="Suggested questions">
                    {dives.map((q) => <button key={q} type="button" onClick={() => send(q)}><span>{q}</span><Arrow /></button>)}
                  </div>
                </div>
              )}
            </div>
  );

  return (
    <>
      {picking && <PickMode picked={pickedEls} count={picked.length} onPick={addPick} onUnpick={removePick} onDone={donePicking} bar />}
      {/* The window steps aside while picking, so the whole page can be clicked. */}
      <aside data-ask-ui role="complementary" aria-label="Ask about this page" style={{ width: `min(100vw, ${WIDTH}px)` }}
        className={`ask-panel fixed z-50 ${picking ? "hidden" : "flex"} flex-col overflow-hidden`}>
        <header className="ask-head">
          <span className="ask-avatar" aria-hidden><ChatIcon /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[14px] font-semibold leading-5">Ask about this page</h2>
            {pageName && <div className="muted truncate text-xs leading-4">{pageName}</div>}
          </div>
          {msgs.length > 0 && (
            <button type="button" disabled={busy} onClick={() => setMsgs([])} className="ask-icon" title="Start a new conversation" aria-label="New chat">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden><path d="M8 3v10M3 8h10" /></svg>
            </button>
          )}
          <button type="button" onClick={() => setOpen(false)} aria-label="Close" title="Close (Esc)" className="ask-icon">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 6l4 4 4-4" /></svg>
          </button>
        </header>

        <div ref={scroller} className="ask-body min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 text-[13.5px]">
          {info && !info.owner && (
            <Notice title="This browser can't ask questions yet">
              Questions cost money on the store&apos;s Claude account, so they need you to sign in. <Link href="/signin" className="underline">Sign in</Link> to ask here.
            </Notice>
          )}
          {info?.owner && !info.enabled && <KeyForm onSaved={setInfo} />}
          {msgs.length === 0 && !blocked && !picked.length && !picking && (
            <div className="space-y-4">
              <button type="button" onClick={() => setPicking(true)} className="ask-pick-cta">
                <span className="ask-pick-icon"><Crosshair /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Pick something on the page</span>
                  <span className="muted block text-xs">Click a number, chart, table or row to ask about it</span>
                </span>
              </button>
              <div>
                <div className="ask-label">Or ask about the whole page</div>
                <div className="ask-list">
                  {STARTERS.map((s) => <button key={s} type="button" onClick={() => send(s)}><span>{s}</span><Arrow /></button>)}
                </div>
              </div>
            </div>
          )}
          {msgs.length === 0 && picksBlock}
          {msgs.map((m, i) => m.role === "user" ? (
            <div key={i} className="flex flex-col items-end gap-1.5">
              {m.about && <div className="ask-about" title={m.about}><Crosshair />{m.about}</div>}
              <div className="ask-user">{m.text}</div>
            </div>
          ) : (
            <div key={i} className={`ask-answer ${m.failed ? "text-[var(--bad-text)]" : ""}`}>
              {m.text && <Markdown text={m.text} />}
              {busy && i === msgs.length - 1 && <div className="muted mt-2 flex items-center gap-2 text-xs" aria-live="polite"><Dots /> {status || (m.text ? "" : "Working")}</div>}
            </div>
          ))}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="ask-foot">
          {picking && (
            <div role="status" className="ask-pickbar">
              <span className="ask-pulse" aria-hidden />
              <span className="min-w-0 flex-1">{picked.length ? `${picked.length} picked. Click more on the page, or finish.` : "Click a number, chart, table or row on the page."}</span>
              <button type="button" onClick={donePicking} className="btn btn-sm">{picked.length ? "Done" : "Cancel"}</button>
            </div>
          )}
          {msgs.length > 0 && picksBlock}
          <div className={`ask-composer ${blocked ? "opacity-60" : ""}`}>
            <textarea ref={box} value={input} rows={Math.min(6, Math.max(2, input.split("\n").length))} maxLength={4000} disabled={Boolean(blocked)}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); } }}
              placeholder={picked.length ? "Ask about what you picked…" : "Ask about this page or any number…"} aria-label="Your question" />
            <div className="flex items-center gap-1">
              {!picking && pickBtn}
              <Select ariaLabel="Claude model" options={MODEL_OPTIONS} value={prefs.model} onChange={(model) => setPrefs((p) => ({ ...p, model }))} disabled={busy} wide className="ui-sm" />
              <Select ariaLabel="Effort" prefix="Effort" options={EFFORT_OPTIONS} value={prefs.effort} onChange={(effort) => setPrefs((p) => ({ ...p, effort }))} disabled={busy} wide className="ui-sm" />
              <span className="flex-1" />
              {busy
                ? <button type="button" onClick={() => abort.current?.abort()} className="ask-send" aria-label="Stop" title="Stop"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><rect width="10" height="10" rx="2" fill="currentColor" /></svg></button>
                : <button type="submit" disabled={!input.trim() || Boolean(blocked)} className="ask-send" aria-label="Send" title="Send (Enter)"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" /></svg></button>}
            </div>
          </div>
          <p className="muted text-center text-[11px]">Read-only: it looks at your data but can&apos;t change anything.{info && info.enabled && info.owner && info.left <= 20 ? ` ${info.left} questions left today.` : ""}</p>
        </form>
      </aside>
      {launcher}
    </>
  );
}

function ChatIcon() {
  return <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" /></svg>;
}

function Arrow() {
  return <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0"><path d="M3 8h10M9 4l4 4-4 4" /></svg>;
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
    <form onSubmit={save} className="ask-note space-y-2">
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
    <div className="ask-note">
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
