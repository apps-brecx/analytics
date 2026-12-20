"use client";
// The search box at the top of a list page (Customers, Products). Same look as the other inputs.
// With `kind` it looks that record type up as you type and lists matches under the box;
// with `onChange` it only reports what was typed, so the page can narrow its own table.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Hit, Kind, SearchResult } from "@/lib/search";
import { Popover } from "@/components/ui/Popover";
import { Tag } from "./Bits";
import { markNav } from "@/components/shell/RouteBusy";

const many = (n: number) => (n >= 10_000 ? `${n.toLocaleString()}+` : n.toLocaleString());

export function PageSearch({ kind, placeholder, label, value, onChange, className = "" }: {
  kind?: Kind; placeholder: string; label: string; value?: string; onChange?: (q: string) => void; className?: string;
}) {
  const router = useRouter();
  const [own, setOwn] = useState("");
  const q = value ?? own;
  const [res, setRes] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const term = q.trim();
  const lookup = Boolean(kind) && term.replace(/^#/, "").length >= 2;

  // Look up a moment after typing pauses; answers to older keystrokes are dropped.
  useEffect(() => {
    if (!kind || !lookup) { setRes(null); setBusy(false); setFailed(false); return; }
    const ctl = new AbortController();
    setBusy(true);
    const t = setTimeout(() => {
      fetch(`/api/search?in=${kind}&limit=8&q=${encodeURIComponent(term)}`, { signal: ctl.signal, headers: { accept: "application/json" } })
        .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<SearchResult>; })
        .then((r) => { setRes(r); setFailed(false); setBusy(false); setActive(0); })
        .catch((e) => { if ((e as Error).name !== "AbortError") { setFailed(true); setBusy(false); } });
    }, 60);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [kind, lookup, term]);

  const group = res?.groups.find((g) => g.kind === kind);
  const hits: Hit[] = group?.hits ?? [];
  const all = kind ? `/search?q=${encodeURIComponent(term)}&in=${kind}` : "";
  const rows = hits.length + (hits.length ? 1 : 0); // matches, then "see all"
  const set = (v: string) => { if (value === undefined) setOwn(v); onChange?.(v); if (kind) setOpen(true); };
  const go = (i: number) => { const h = hits[i]; markNav(); router.push(h ? h.href : all); setOpen(false); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { if (open) { e.preventDefault(); setOpen(false); } else if (q) { e.preventDefault(); set(""); } }
    else if (!kind) return;
    else if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(rows - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter" && lookup) { e.preventDefault(); go(hits.length ? active : -1); }
  };

  return (
    <div ref={box} className={`psrch ${className}`}>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden className="psrch-ico"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3.2 3.2" /></svg>
      <input ref={input} value={q} onChange={(e) => set(e.target.value)} onFocus={() => { if (kind && lookup) setOpen(true); }} onKeyDown={onKeyDown}
        className="input psrch-input" placeholder={placeholder} aria-label={label} autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={80}
        role={kind ? "combobox" : "searchbox"} aria-expanded={kind ? open && lookup : undefined} aria-controls={kind ? "psrch-list" : undefined}
        aria-activedescendant={kind && open && rows ? `psrch-${active}` : undefined} />
      {busy && <span className="srch-spin psrch-spin" aria-hidden />}
      {q && !busy && <button type="button" className="psrch-clear" aria-label="Clear search" onClick={() => { set(""); setOpen(false); input.current?.focus(); }}>×</button>}
      {kind && (
        <Popover open={open && lookup && (Boolean(res) || failed)} onClose={() => setOpen(false)} anchor={box} label={label} role="listbox" id="psrch-list" trapFocus={false} matchWidth className="psrch-pop">
          {hits.map((h, i) => (
            <a key={h.id} id={`psrch-${i}`} role="option" aria-selected={i === active} href={h.href} className={`srch-opt ${i === active ? "on" : ""}`}
              onMouseMove={() => setActive(i)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); go(i); }}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2"><span className="truncate font-medium">{h.title}</span>{h.flag && <Tag>{h.flag}</Tag>}</span>
                <span className="muted block truncate text-xs">{h.sub}</span>
              </span>
              {h.meta && <span className="shrink-0 text-[13px] tabular-nums">{h.meta}</span>}
            </a>
          ))}
          {hits.length > 0 && (
            <a id={`psrch-${hits.length}`} role="option" aria-selected={active === hits.length} href={all} className={`srch-opt ${active === hits.length ? "on" : ""}`}
              onMouseMove={() => setActive(hits.length)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); go(-1); }}>
              <span className="srch-all">{(group?.total ?? 0) > hits.length ? `See all ${many(group!.total)}` : "Open on the results page"} for &ldquo;{term}&rdquo;</span>
            </a>
          )}
          {res && !hits.length && !failed && <div className="srch-empty">{res.locked ? <>Customers show up once you <a href="/signin" className="underline">sign in</a>.</> : <>Nothing matches &ldquo;{term}&rdquo;.</>}</div>}
          {failed && <div className="srch-empty">Search could not be reached. Try again.</div>}
        </Popover>
      )}
    </div>
  );
}
