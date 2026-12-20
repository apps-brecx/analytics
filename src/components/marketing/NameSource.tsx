"use client";
import { useState, useTransition } from "react";
import { nameSource } from "@/app/actions/marketing";
import { useBusy } from "@/components/shell/RouteBusy";

/** A small "Name" link next to an Impact partner number; typing a name saves it for every page. */
export function NameSource({ k, current }: { k: string; current: string }) {
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  useBusy(busy);
  const [err, setErr] = useState<string | null>(null);
  const isNumber = /^Impact partner \d+$/.test(current);
  if (!open) return <button type="button" className="muted text-xs underline" onClick={() => setOpen(true)}>{isNumber ? "Name it" : "Rename"}</button>;
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name") ?? "");
        start(async () => { try { await nameSource(k, name); setOpen(false); setErr(null); } catch (x) { setErr((x as Error).message); } });
      }}
    >
      <input name="name" autoFocus defaultValue={isNumber ? "" : current} placeholder={`Name for ${k.replace("impact:", "partner ")}`} className="input w-44 text-xs" style={{ minHeight: 24, padding: "1px 6px" }} />
      <button className="btn btn-sm" disabled={busy}>{busy ? "Saving" : "Save"}</button>
      <button type="button" className="muted text-xs" onClick={() => setOpen(false)}>Cancel</button>
      {err && <span className="text-xs" style={{ color: "var(--bad-text)" }}>{err}</span>}
    </form>
  );
}
