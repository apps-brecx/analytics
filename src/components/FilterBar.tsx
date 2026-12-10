"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { saveChannelSet, saveIncludedChannels, deleteChannelSet } from "@/app/actions/channels";

type Ch = { key: string; name: string; included: boolean; orderCount: number };
const PRESETS: [string, string][] = [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["14d", "Last 14 days"], ["30d", "Last 30 days"], ["90d", "Last 90 days"], ["mtd", "Month to date"], ["qtd", "Quarter to date"], ["ytd", "Year to date"], ["custom", "Custom"]];
const MODELS: [string, string][] = [["house", "House"], ["markov", "Data-driven"], ["first_click", "First click"], ["last_click", "Last click"], ["last_non_direct", "Last non-direct"], ["linear", "Linear"], ["time_decay", "Time decay"], ["position", "Position based"]];

export function FilterBar(props: { preset: string; from: string; to: string; compare: string; model: string; window: number; channels: Ch[]; sets: { id: string; name: string; keys: string[] }[]; showAttribution: boolean; synced: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string[]>(props.channels.filter((c) => c.included).map((c) => c.key));
  const [setName, setSetName] = useState("");

  const go = (over: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(over)) { if (v == null || v === "") p.delete(k); else p.set(k, v); }
    start(() => router.push(`${path}?${p.toString()}`));
  };
  const included = props.channels.filter((c) => c.included);
  const label = included.length === props.channels.length ? "All channels" : included.length === 0 ? "No channels" : included.length <= 2 ? included.map((c) => c.name).join(", ") : `${included.length} of ${props.channels.length} channels`;

  return (
    <div className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--bg)]/95 px-6 py-3 backdrop-blur">
      <select className="input" value={props.preset} onChange={(e) => go({ range: e.target.value, ...(e.target.value === "custom" ? { from: props.from, to: props.to } : { from: null, to: null }) })} aria-label="Date range">
        {PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {props.preset === "custom" && (
        <>
          <input type="date" className="input" defaultValue={props.from} onChange={(e) => go({ from: e.target.value })} aria-label="From" />
          <span className="muted text-sm">to</span>
          <input type="date" className="input" defaultValue={props.to} onChange={(e) => go({ to: e.target.value })} aria-label="To" />
        </>
      )}
      <span className="muted text-sm">vs</span>
      <select className="input" value={props.compare} onChange={(e) => go({ compare: e.target.value === "previous_period" ? null : e.target.value })} aria-label="Compare to">
        <option value="previous_period">Previous period</option>
        <option value="previous_year">Same period last year</option>
        <option value="none">No comparison</option>
      </select>

      <div className="relative">
        <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open}>Sales channels: {label} ▾</button>
        {open && (
          <div className="card absolute left-0 top-full z-40 mt-1 w-80 p-3 shadow-xl">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="muted">Counted everywhere in the dashboard</span>
              <span className="flex gap-2"><button className="underline" onClick={() => setSel(props.channels.map((c) => c.key))}>All</button><button className="underline" onClick={() => setSel([])}>None</button></span>
            </div>
            <div className="max-h-72 space-y-1 overflow-auto">
              {props.channels.map((c) => (
                <label key={c.key} className="flex cursor-pointer items-center justify-between gap-2 rounded px-1 py-1 text-sm hover:bg-[var(--grid)]">
                  <span className="flex items-center gap-2"><input type="checkbox" checked={sel.includes(c.key)} onChange={(e) => setSel(e.target.checked ? [...sel, c.key] : sel.filter((k) => k !== c.key))} />{c.name}</span>
                  <span className="muted text-xs tabular-nums">{c.orderCount.toLocaleString()} orders</span>
                </label>
              ))}
              {!props.channels.length && <p className="muted text-sm">Channels appear after the first Shopify sync.</p>}
            </div>
            {props.sets.length > 0 && (
              <div className="mt-2 border-t border-[var(--border)] pt-2">
                <div className="muted mb-1 text-xs">Saved sets</div>
                <div className="flex flex-wrap gap-1">
                  {props.sets.map((s) => (
                    <span key={s.id} className="flex items-center rounded border border-[var(--border)] text-xs">
                      <button className="px-2 py-1" onClick={() => setSel(s.keys)}>{s.name}</button>
                      <button className="px-1 opacity-60" aria-label={`Delete ${s.name}`} onClick={() => start(() => deleteChannelSet(s.id))}>×</button>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-3 flex items-center gap-2">
              <input className="input flex-1" placeholder="Save as set (optional)" value={setName} onChange={(e) => setSetName(e.target.value)} />
              <button className="btn btn-primary" disabled={pending} onClick={() => start(async () => { if (setName) await saveChannelSet(setName, sel); await saveIncludedChannels(sel); setOpen(false); setSetName(""); router.refresh(); })}>Apply</button>
            </div>
          </div>
        )}
      </div>

      {props.showAttribution && (
        <>
          <select className="input" value={props.model} onChange={(e) => go({ model: e.target.value === "house" ? null : e.target.value })} aria-label="Attribution model">
            {MODELS.map(([v, l]) => <option key={v} value={v}>Model: {l}</option>)}
          </select>
          <select className="input" value={props.window} onChange={(e) => go({ window: e.target.value === "30" ? null : e.target.value })} aria-label="Attribution window">
            {[1, 7, 30, 90].map((w) => <option key={w} value={w}>{w}-day window</option>)}
          </select>
        </>
      )}
      <span className="muted ml-auto text-xs">{pending ? "Loading…" : props.synced}</span>
    </div>
  );
}
