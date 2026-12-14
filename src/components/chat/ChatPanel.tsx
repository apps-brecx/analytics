"use client";
// The AI assistant: a button on every page that opens a side panel. Each
// question is sent with the page the owner is on, its filters, the text on
// screen and anything they highlighted, so "what does this mean?" just works.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Markdown } from "./Markdown";

type Msg = { role: "user" | "assistant"; text: string; about?: string; failed?: boolean };
type Info = { owner: boolean; enabled: boolean; left: number; limit: number };
type Ev = { type: "text" | "status"; text: string } | { type: "done" } | { type: "error"; message: string };

const STORE = "sa_chat_v1", OPEN = "sa_chat_open";
const WIDE = 1280, WIDTH = 420;
const STARTERS = ["Explain this page to me", "What changed compared with the previous period, and why?", "What here should I look into first?", "Can I rely on these numbers?"];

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
  const [selected, setSelected] = useState("");
  const [info, setInfo] = useState<Info | null>(null);
  const [loaded, setLoaded] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  // Restore the conversation and whether the panel was open, so both survive moving between pages.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "[]");
      if (Array.isArray(saved)) setMsgs(saved.filter((m) => m && typeof m.text === "string").slice(-60));
      setOpen(localStorage.getItem(OPEN) === "1");
    } catch { /* storage unavailable: start empty */ }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded || busy) return;
    try { localStorage.setItem(STORE, JSON.stringify(msgs.slice(-60))); localStorage.setItem(OPEN, open ? "1" : "0"); } catch { /* ignore */ }
  }, [msgs, open, loaded, busy]);

  useEffect(() => {
    if (!open) return;
    fetch("/api/chat").then((r) => r.json()).then(setInfo).catch(() => {});
    box.current?.focus();
  }, [open]);

  // On wide screens the page moves over instead of being covered.
  useEffect(() => {
    const apply = () => { document.body.style.paddingRight = open && window.innerWidth >= WIDE ? `${WIDTH}px` : ""; };
    apply();
    window.addEventListener("resize", apply);
    return () => { window.removeEventListener("resize", apply); document.body.style.paddingRight = ""; };
  }, [open]);

  // Remember what the owner last highlighted on the page (not inside the panel).
  useEffect(() => {
    const onSel = () => {
      const s = window.getSelection();
      const text = s?.toString().trim() ?? "";
      if (!text || !s?.anchorNode) return;
      const el = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode.parentElement;
      if (el?.closest("main")) setSelected(text.replace(/\s+/g, " ").slice(0, 1500));
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, []);
  useEffect(() => { setSelected(""); }, [path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && open && !busy) setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy]);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [msgs, status, open]);

  const send = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    const about = selected;
    const history = msgs.filter((m) => !m.failed);
    setMsgs([...msgs, { role: "user", text, ...(about ? { about } : {}) }, { role: "assistant", text: "" }]);
    setInput(""); setSelected(""); setBusy(true); setStatus("Reading the page");
    const patch = (fn: (m: Msg) => Msg) => setMsgs((cur) => cur.map((m, i) => (i === cur.length - 1 ? fn(m) : m)));
    const fail = (message: string) => patch((m) => ({ ...m, text: m.text ? `${m.text}\n\n${message}` : message, failed: true }));
    const ctl = (abort.current = new AbortController());
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "content-type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({ messages: [...history.map(({ role, text: t }) => ({ role, text: t })), { role: "user", text }], page: { ...pageSnapshot(), selected: about } }),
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
  }, [busy, msgs, selected]);

  const blocked = info && (!info.owner || !info.enabled);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} aria-label="Open the AI assistant"
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-white shadow-lg hover:brightness-110">
        <Spark /> Ask AI
      </button>
    );
  }

  return (
    <aside role="complementary" aria-label="AI assistant" style={{ width: `min(100vw, ${WIDTH}px)` }}
      className="fixed right-0 top-0 z-50 flex h-dvh flex-col border-l border-[var(--border)] bg-[var(--surface-1)] shadow-xl">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold"><span className="text-[var(--accent)]"><Spark /></span> Ask AI</div>
        <div className="flex items-center gap-1">
          {msgs.length > 0 && <button type="button" disabled={busy} onClick={() => setMsgs([])} className="muted rounded-md px-2 py-1 text-xs hover:bg-[var(--grid)] disabled:opacity-50">New chat</button>}
          <button type="button" onClick={() => setOpen(false)} aria-label="Close the assistant" className="muted rounded-md px-2 py-1 text-lg leading-none hover:bg-[var(--grid)]">×</button>
        </div>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm">
        {info && !info.owner && (
          <Notice title="This browser can't use the assistant yet">
            Questions cost money on the store&apos;s Claude account, so only the owner&apos;s browser can ask. Enter the owner code on the <Link href="/connections" className="underline">Connections page</Link> to use it here.
          </Notice>
        )}
        {info?.owner && !info.enabled && <KeyForm onSaved={setInfo} />}
        {msgs.length === 0 && !blocked && (
          <div className="space-y-3">
            <p className="muted">Ask anything about this page or the store&apos;s numbers. I can see the page you&apos;re on and look up the data behind it. Highlight a number or a row first to ask about just that.</p>
            <div className="flex flex-col items-start gap-2">
              {STARTERS.map((s) => <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-[var(--border)] px-3 py-1.5 text-left text-[13px] hover:bg-[var(--grid)]">{s}</button>)}
            </div>
          </div>
        )}
        {msgs.map((m, i) => m.role === "user" ? (
          <div key={i} className="flex flex-col items-end gap-1">
            {m.about && <div className="muted max-w-[85%] truncate text-xs">About: “{m.about}”</div>}
            <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-[var(--accent)] px-3 py-2 text-white">{m.text}</div>
          </div>
        ) : (
          <div key={i} className={m.failed ? "text-[var(--bad-text)]" : ""}>
            {m.text && <Markdown text={m.text} />}
            {busy && i === msgs.length - 1 && <div className="muted mt-2 flex items-center gap-2 text-xs" aria-live="polite"><Dots /> {status || (m.text ? "" : "Thinking")}</div>}
          </div>
        ))}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="border-t border-[var(--border)] p-3">
        {selected && (
          <div className="mb-2 flex items-center gap-2 rounded-md bg-[var(--grid)] px-2 py-1 text-xs">
            <span className="min-w-0 flex-1 truncate">About: “{selected}”</span>
            <button type="button" onClick={() => setSelected("")} aria-label="Don't include the highlighted text" className="muted px-1">×</button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea ref={box} value={input} rows={Math.min(6, Math.max(1, input.split("\n").length))} maxLength={4000} disabled={Boolean(blocked)}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); } }}
            placeholder="Ask about this page or any number…" aria-label="Your question"
            className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)] disabled:opacity-50" />
          {busy
            ? <button type="button" onClick={() => abort.current?.abort()} className="btn">Stop</button>
            : <button type="submit" disabled={!input.trim() || Boolean(blocked)} className="btn btn-primary disabled:opacity-50">Send</button>}
        </div>
        <p className="muted mt-2 text-[11px]">Reads this dashboard&apos;s data and can&apos;t change anything. No customer names or contact details are stored or sent.{info && info.enabled && info.owner && info.left <= 20 ? ` ${info.left} questions left today.` : ""}</p>
      </form>
    </aside>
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
    <form onSubmit={save} className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
      <div className="font-medium">One step left: a Claude API key</div>
      <p className="muted text-[13px]">The assistant runs on Claude, which is billed by use on your own Claude account. Create a key in the <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener" className="underline">Claude Console</a>, paste it here, and you can start asking.</p>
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
    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
      <div className="font-medium">{title}</div>
      <p className="muted mt-1 text-[13px]">{children}</p>
    </div>
  );
}

function Spark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 2l1.9 5.6a3 3 0 0 0 1.9 1.9L21.4 11.4l-5.6 1.9a3 3 0 0 0-1.9 1.9L12 20.8l-1.9-5.6a3 3 0 0 0-1.9-1.9L2.6 11.4l5.6-1.9a3 3 0 0 0 1.9-1.9L12 2z" />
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
