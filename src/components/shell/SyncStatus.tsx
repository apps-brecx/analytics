"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { Chevron, Popover } from "../ui/Popover";

export type SyncItem = { key: string; label: string; state: "live" | "ok" | "late" | "failed"; age: string; note: string };
const DOT: Record<SyncItem["state"], string> = { live: "var(--st-good)", ok: "var(--st-good)", late: "var(--st-warn)", failed: "var(--st-critical)" };

/** One small "Synced" button in the header; the list of sources and their ages opens on click. */
export function SyncStatus({ items, newest }: { items: SyncItem[]; newest: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const failed = items.filter((i) => i.state === "failed").length;
  const late = items.filter((i) => i.state === "late").length;
  const state: SyncItem["state"] = !items.length ? "late" : failed ? "failed" : late ? "late" : "ok";
  const text = !items.length ? "Not synced yet" : failed ? `${failed} sync${failed > 1 ? "s" : ""} failed` : late ? `${late} source${late > 1 ? "s" : ""} late` : `Synced ${newest}`;
  return (
    <>
      <button ref={btn} type="button" className="hdr-ghost" aria-haspopup="dialog" aria-expanded={open} aria-label={text} title={text} onClick={() => setOpen(!open)}>
        <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: DOT[state] }} aria-hidden />
        <span className={`ui-long ${failed ? "text-[var(--bad-text)]" : ""}`}>{text}</span><span className={`ui-short ${failed ? "text-[var(--bad-text)]" : ""}`}>{!items.length ? "Not synced" : failed ? "Sync failed" : late ? "Late" : "Synced"}</span><Chevron open={open} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} label="Data sources" className="ui-menu-pop">
        <div className="muted mb-1.5 text-xs">Last update from each source</div>
        <ul className="space-y-0.5">
          {items.map((f) => (
            <li key={f.key} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm" title={f.note}>
              <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: DOT[f.state] }} aria-hidden />
              <span className="flex-1">{f.label}</span>
              <span className={`text-xs ${f.state === "failed" ? "font-medium text-[var(--bad-text)]" : "muted"}`}>{f.state === "failed" ? "failed" : f.state === "live" ? "live" : f.age}</span>
            </li>
          ))}
          {!items.length && <li className="muted text-sm">Nothing has synced yet.</li>}
        </ul>
        <div className="mt-2 border-t border-[var(--border)] pt-2 text-xs"><Link className="ui-link" href="/health" onClick={() => setOpen(false)}>Open Data quality</Link></div>
      </Popover>
    </>
  );
}
