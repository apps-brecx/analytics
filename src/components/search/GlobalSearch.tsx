"use client";
// The search box on every page. Click it, or press "/" or Ctrl/Cmd+K, type anything
// (an order number, a product, a SKU, a customer's email, a campaign, a discount code)
// and pick a result with the mouse or the arrow keys.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import type { Group, Hit, SearchResult } from "@/lib/search";
import { KindIcon, Tag } from "./Bits";
import { useBusy } from "@/components/shell/RouteBusy";

/** Counts stop at 10,000 per group (see COUNT_CAP in lib/search). */
const many = (n: number) => (n >= 10_000 ? `${n.toLocaleString()}+` : n.toLocaleString());

type Item = { key: string; href: string; node: React.ReactNode };
export type Fetcher = (q: string, signal: AbortSignal) => Promise<SearchResult>;

const defaultFetch: Fetcher = async (q, signal) => {
  const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal, headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
};

const RECENT_KEY = "sa_recent_searches";
function recent(): string[] { try { return (JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[]).slice(0, 5); } catch { return []; } }
function remember(q: string) { try { localStorage.setItem(RECENT_KEY, JSON.stringify([q, ...recent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 5))); } catch { /* private mode */ } }

export function GlobalSearch({ pages, fetcher = defaultFetch, go, compact = false }: { pages: [string, string][]; fetcher?: Fetcher; go?: (href: string) => void; compact?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [past, setPast] = useState<string[]>([]);
  const [going, setGoing] = useState<string | null>(null); // the page being opened; the panel stays up with a spinner until it has loaded
  const [pending, startNav] = useTransition();
  useBusy(pending);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => setMounted(true), []);

  // "/" or Ctrl/Cmd+K opens it from anywhere, unless the person is typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if (!trigger.current || trigger.current.offsetParent === null) return; // the copy of the box that is hidden at this screen size stays shut
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setPast(recent());
    const t = setTimeout(() => input.current?.focus(), 0);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { clearTimeout(t); document.body.style.overflow = prev; };
  }, [open]);

  // Look up as the person types, a moment after they pause; drop answers to older keystrokes.
  useEffect(() => {
    const term = q.trim();
    if (!open || term.replace(/^#/, "").length < 2) { setRes(null); setBusy(false); setFailed(false); return; }
    const ctl = new AbortController();
    setBusy(true);
    const t = setTimeout(() => {
      fetcher(term, ctl.signal).then((r) => { setRes(r); setFailed(false); setBusy(false); setActive(0); }).catch((e) => { if ((e as Error).name !== "AbortError") { setFailed(true); setBusy(false); } });
    }, 60);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, open, fetcher]);

  const close = useCallback(() => { setOpen(false); setQ(""); setRes(null); setActive(0); trigger.current?.focus(); }, []);
  const visit = useCallback((href: string) => {
    const term = q.trim();
    if (term.length >= 2) remember(term);
    if (go) { close(); go(href); return; }
    setGoing(href);
    startNav(() => router.push(href));
  }, [q, close, go, router]);
  // Close once the page that was picked has loaded, so the box never vanishes into a blank wait.
  useEffect(() => { if (going && !pending) { setGoing(null); close(); } }, [going, pending, close]);

  const term = q.trim();
  const pageHits = useMemo(() => (term.length < 2 ? [] : pages.filter(([, label]) => label.toLowerCase().includes(term.toLowerCase())).slice(0, 3)), [pages, term]);
  const groups: Group[] = useMemo(() => res?.groups ?? [], [res]); // the last answer stays on screen while the next one loads

  // One flat list for the arrow keys: results, then matching dashboard pages, then "see everything".
  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    if (term.replace(/^#/, "").length < 2) {
      for (const p of past) out.push({ key: `r:${p}`, href: `/search?q=${encodeURIComponent(p)}`, node: <RowBody icon="page" title={p} sub="Recent search" /> });
      return out;
    }
    for (const g of groups) for (const h of g.hits) out.push({ key: `${h.kind}:${h.id}`, href: h.href, node: <HitBody hit={h} /> });
    for (const [href, label] of pageHits) out.push({ key: `p:${href}`, href, node: <RowBody icon="page" title={label} sub="Dashboard page" /> });
    if (groups.length) out.push({ key: "all", href: `/search?q=${encodeURIComponent(term)}`, node: <span className="srch-all">{(res?.count ?? 0) > 1 ? `See all ${many(res!.count)} results` : "Open on the results page"} for &ldquo;{term}&rdquo;</span> });
    return out;
  }, [groups, pageHits, past, term, res]);

  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "Tab") { // stay inside the window while it is open
      const els = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("input,button,a[href]")).filter((x) => x.offsetParent);
      const first = els[0], last = els[els.length - 1], at = document.activeElement;
      if (e.shiftKey && at === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first?.focus(); }
    }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const it = items[active];
      if (it) visit(it.href); else if (term.length >= 2) visit(`/search?q=${encodeURIComponent(term)}`);
    }
  };

  // Where each group starts in the flat list, so headings sit above their rows.
  let i = 0;
  const showGroups = term.replace(/^#/, "").length >= 2;
  const nothing = showGroups && !busy && !failed && res && !res.locked && !groups.length && !pageHits.length;

  return (
    <>
      <button ref={trigger} type="button" className={`srch-trigger ${compact ? "compact" : ""}`} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Search orders, products, customers and more">
        <SearchIcon />
        <span className="flex-1 truncate text-left">{compact ? "Search" : "Search orders, products, customers…"}</span>
        <kbd className="srch-kbd" aria-hidden>/</kbd>
      </button>
      {open && mounted && createPortal(
        <div className="srch-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="srch-panel" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={onKeyDown}>
            <div className="srch-head">
              <SearchIcon />
              <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} className="srch-input" placeholder="Order number, customer name or email, product, SKU, campaign, code…"
                autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={80} role="combobox" aria-expanded="true" aria-controls="srch-list" aria-activedescendant={items[active] ? `srch-${active}` : undefined} aria-label="Search" />
              {(busy || going) && <span className="srch-spin" aria-hidden />}
              <button type="button" className="srch-esc" onClick={close}>Esc</button>
            </div>
            <div ref={list} id="srch-list" role="listbox" className="srch-list">
              {!showGroups && !past.length && (
                <div className="srch-empty">
                  <div className="font-medium text-[var(--text-primary)]">Find anything in your data</div>
                  <ul className="mt-2 space-y-1">
                    <li><b>#48213</b> or a tracking number opens the order with its items, costs, profit and the visit that led to it</li>
                    <li><b>vanilla</b> or <b>SY-5514</b> opens the product with sales, margin, stock and cost history</li>
                    <li><b>sarah</b> or part of an email finds the customer and every order they placed</li>
                    <li><b>retargeting</b> finds campaigns, ad sets and ads; <b>WELCOME15</b> finds a discount code</li>
                  </ul>
                </div>
              )}
              {!showGroups && past.length > 0 && <div className="srch-group">Recent</div>}
              {!showGroups && items.map((it) => { const idx = i++; return <Opt key={it.key} it={it} idx={idx} active={active} setActive={setActive} visit={visit} />; })}
              {showGroups && groups.map((g) => (
                <div key={g.kind}>
                  <div className="srch-group"><span>{g.label}</span>{g.total > g.hits.length && <span className="tabular-nums">{g.hits.length} of {many(g.total)}</span>}</div>
                  {g.hits.map((h) => { const idx = i++; return <Opt key={`${h.kind}:${h.id}`} it={items[idx]} idx={idx} active={active} setActive={setActive} visit={visit} />; })}
                </div>
              ))}
              {showGroups && busy && !groups.length && !failed && <div className="srch-empty">Searching&hellip;</div>}
              {showGroups && pageHits.length > 0 && <div className="srch-group">Go to</div>}
              {showGroups && pageHits.map(() => { const idx = i++; return <Opt key={items[idx].key} it={items[idx]} idx={idx} active={active} setActive={setActive} visit={visit} />; })}
              {showGroups && groups.length > 0 && items[i] && (() => { const idx = i++; return <Opt key="all" it={items[idx]} idx={idx} active={active} setActive={setActive} visit={visit} />; })()}
              {nothing && (
                <div className="srch-empty">
                  <div className="font-medium text-[var(--text-primary)]">Nothing matches &ldquo;{term}&rdquo;</div>
                  <p className="mt-1">Names, emails, order numbers, products, SKUs and campaigns match on any part. Tracking numbers need to be typed in full.</p>
                </div>
              )}
              {showGroups && failed && <div className="srch-empty">Search could not be reached. Check your connection and try again.</div>}
              {showGroups && res?.locked && !failed && (
                <div className="srch-note">Orders, customers and visitors show up once you <a href="/signin" className="link">sign in</a>.</div>
              )}
            </div>
            {going && <div className="srch-going" role="status">Opening&hellip;</div>}
            <div className="srch-foot" aria-hidden>
              <span><kbd className="srch-kbd">↑</kbd><kbd className="srch-kbd">↓</kbd> move</span>
              <span><kbd className="srch-kbd">Enter</kbd> open</span>
              <span><kbd className="srch-kbd">Esc</kbd> close</span>
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}

function Opt({ it, idx, active, setActive, visit }: { it: Item; idx: number; active: number; setActive: (n: number) => void; visit: (href: string) => void }) {
  if (!it) return null;
  return (
    <a id={`srch-${idx}`} data-i={idx} role="option" aria-selected={idx === active} href={it.href} className={`srch-opt ${idx === active ? "on" : ""}`}
      onMouseMove={() => { if (idx !== active) setActive(idx); }} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); visit(it.href); }}>
      {it.node}
    </a>
  );
}

function HitBody({ hit }: { hit: Hit }) {
  return (
    <>
      <span className="srch-ico"><KindIcon kind={hit.kind} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2"><span className="truncate font-medium">{hit.title}</span>{hit.flag && <Tag>{hit.flag}</Tag>}</span>
        <span className="muted block truncate text-xs">{hit.sub}</span>
      </span>
      {hit.meta && <span className="shrink-0 text-sm tabular-nums">{hit.meta}</span>}
    </>
  );
}

function RowBody({ icon, title, sub }: { icon: "page"; title: string; sub: string }) {
  return (
    <>
      <span className="srch-ico"><KindIcon kind={icon} /></span>
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{title}</span><span className="muted block truncate text-xs">{sub}</span></span>
    </>
  );
}

function SearchIcon() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden className="shrink-0"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3.2 3.2" /></svg>;
}
