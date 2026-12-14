"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { saveChannelSet, saveIncludedChannels, deleteChannelSet } from "@/app/actions/channels";
import type { Preset, Range } from "@/lib/days";
import { ComparePicker, DateRangePicker } from "./ui/DatePickers";
import { Chevron, Popover } from "./ui/Popover";
import { Select } from "./ui/Select";
import { MODEL_HELP, type Model } from "@/lib/attribution";

type Ch = { key: string; name: string; included: boolean; orderCount: number };
const MODELS = [["house", "Our model"], ["markov", "Data-driven"], ["first_click", "First click"], ["last_click", "Last click"], ["last_non_direct", "Last non-direct"], ["linear", "Linear"], ["linear_paid", "Linear paid"], ["time_decay", "Time decay"], ["position", "Position based"], ["triple", "Triple Attribution"]].map(([value, label]) => ({ value, label, tip: MODEL_HELP[value as Model] }));
// How far back clicks count for an order. Separate from the model: the model splits credit,
// the lookback window decides which clicks count at all. Applies to every model.
const WINDOW_TIP: Record<number, string> = {
  1: "Only clicks in the day before an order count.",
  7: "Clicks in the 7 days before an order count. Same as Meta's default click window, for comparing with Meta.",
  30: "Clicks in the 30 days before an order count. The default, and the same as Google Ads' default.",
  90: "Clicks in the 90 days before an order count. Shows ads that started longer buying journeys.",
};
const WINDOWS = [1, 7, 30, 90].map((w) => ({ value: String(w), label: w === 1 ? "1 day" : `${w} days`, tip: `${WINDOW_TIP[w]} Applies to every model; the platform columns keep each platform's own window.` }));

export function FilterBar(props: { preset: Preset; range: Range; compare: "previous_period" | "previous_year" | "custom" | "none"; compareRange: Range | null; today: string; model: string; window: number; channels: Ch[]; sets: { id: string; name: string; keys: string[] }[]; showAttribution: boolean; lead?: React.ReactNode; trail?: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const chBtn = useRef<HTMLButtonElement>(null);
  const saved = props.channels.filter((c) => c.included).map((c) => c.key);
  const [sel, setSel] = useState<string[]>(saved);
  const [setName, setSetName] = useState("");

  const go = (over: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(over)) { if (v == null || v === "") p.delete(k); else p.set(k, v); }
    start(() => router.push(`${path}?${p.toString()}`));
  };
  const included = props.channels.filter((c) => c.included);
  const label = included.length === props.channels.length ? "All channels" : included.length === 0 ? "No channels" : included.length <= 2 ? included.map((c) => c.name).join(", ") : `${included.length} of ${props.channels.length}`;

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-1)] px-4 py-2 sm:px-6">
      {props.lead}
      <DateRangePicker preset={props.preset} range={props.range} today={props.today} go={go} />
      <ComparePicker compare={props.compare} compareRange={props.compareRange} range={props.range} today={props.today} go={go} />

      <span className="hdr-sep" aria-hidden />
      <button ref={chBtn} type="button" className={`input ui-trigger ${open ? "open" : ""}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => { if (!open) setSel(saved); setOpen(!open); }}>
        <span className="muted">Sales channels</span><span className="truncate font-medium">{label}</span><Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={chBtn} label="Sales channels" className="ui-menu-pop">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="muted">Counted everywhere in the dashboard</span>
          <span className="flex gap-2"><button type="button" className="ui-link" onClick={() => setSel(props.channels.map((c) => c.key))}>All</button><button type="button" className="ui-link" onClick={() => setSel([])}>None</button></span>
        </div>
        <div className="max-h-72 space-y-0.5 overflow-auto">
          {props.channels.map((c) => (
            <label key={c.key} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1.5 text-sm hover:bg-[var(--surface-2)]">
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
                <span key={s.id} className="flex items-center rounded-md border border-[var(--border)] text-xs">
                  <button type="button" className="px-2 py-1" onClick={() => setSel(s.keys)}>{s.name}</button>
                  <button type="button" className="px-1 opacity-60" aria-label={`Delete ${s.name}`} onClick={() => start(() => deleteChannelSet(s.id))}>×</button>
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="mt-3 flex items-center gap-2">
          <input className="input min-w-0 flex-1" placeholder="Save as set (optional)" aria-label="Save as set (optional)" value={setName} onChange={(e) => setSetName(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => start(async () => { if (setName) await saveChannelSet(setName, sel); await saveIncludedChannels(sel); setOpen(false); setSetName(""); router.refresh(); })}>Apply</button>
        </div>
      </Popover>

      {props.showAttribution && (
        <>
          <Select ariaLabel="Attribution model" prefix="Model" options={MODELS} value={props.model} onChange={(v) => go({ model: v === "house" ? null : v })} />
          <Select ariaLabel="Lookback window" prefix="Lookback window" options={WINDOWS} value={String(props.window)} onChange={(v) => go({ window: v === "30" ? null : v })} />
        </>
      )}
      <span className="ml-auto flex items-center gap-2">
        {pending && <span className="hdr-ghost" aria-live="polite">Loading…</span>}
        {props.trail}
      </span>
    </div>
  );
}
