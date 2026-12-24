"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { saveChannelSet, saveIncludedChannels, deleteChannelSet } from "@/app/actions/channels";
import type { Preset, Range } from "@/lib/days";
import { CalendarIcon, ComparePicker, DateRangePicker } from "./ui/DatePickers";
import { Chevron, Popover } from "./ui/Popover";
import { Select } from "./ui/Select";
import { MODEL_HELP, type Model } from "@/lib/attribution";
import { FILTERS_EVENT } from "./ui/ModelPick";

import { datesFromAddress, rememberDatesInBrowser } from "@/lib/remembered-dates";
import { useBusy } from "@/components/shell/RouteBusy";
import { CopyLink } from "./url/UrlText";

const DATE_KEYS = ["range", "from", "to", "compare", "cfrom", "cto"];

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
/** The header is always one line. When it doesn't fit, it gives up detail step by step until it does:
 *  1 the dates beside "Last 30 days", 2 the words before each value ("Sales channels", "Model"…),
 *  3 the search box's words (icon only), 4 shorter values ("30 days", "Previous", "4/9"), 5 the arrows,
 *  6 comparison, channels, model and lookback move behind a "More filters" button (they open in a row under it),
 *  (phones always use that button: their bar is the page's name, search, dates and filters, see phone.css)
 *  and only past that does the row scroll sideways. Hover or the button's label always gives the full text. */
const FIT_STEPS = 7;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const WINDOWS = [1, 7, 30, 90].map((w) => ({ value: String(w), label: w === 1 ? "1 day" : `${w} days`, tip: `${WINDOW_TIP[w]} Applies to every model; the platform columns keep each platform's own window.` }));

export function FilterBar(props: { preset: Preset; range: Range; compare: "previous_period" | "previous_year" | "custom" | "none"; compareRange: Range | null; today: string; model: string; window: number; channels: Ch[]; sets: { id: string; name: string; keys: string[] }[]; showAttribution: boolean; ownDates?: string | null; lead?: React.ReactNode; trail?: React.ReactNode; userId?: string | null; /** False for viewers: the counted channels are the same for everyone. */ canEdit?: boolean }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  useBusy(pending); // the top loading bar and faded page while new dates or filters load
  const [open, setOpen] = useState(false);
  const chBtn = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const fit = useCallback(() => {
    const el = bar.current;
    if (!el) return;
    if (window.matchMedia("(max-width: 767px)").matches) { el.dataset.fit = "phone"; return; } // phones have their own fixed layout (phone.css)
    if (el.classList.contains("more-open")) return; // the opened filters row is meant to sit under the bar
    for (let step = 0; step <= FIT_STEPS; step++) {
      el.dataset.fit = String(step);
      if (el.scrollWidth <= el.clientWidth + 1) return;
    }
  }, []);
  const saved = props.channels.filter((c) => c.included).map((c) => c.key);
  const [sel, setSel] = useState<string[]>(saved);
  const [setName, setSetName] = useState("");

  const go = (over: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(over)) { if (v == null || v === "") p.delete(k); else p.set(k, v); }
    // Custom comparison dates were picked for the old dates: new dates go back to the previous period,
    // so a 14-day range is never compared with 4 days that sit inside it.
    if ("range" in over && !("compare" in over) && p.get("compare") === "custom") { p.set("compare", "previous_period"); p.delete("cfrom"); p.delete("cto"); }
    if (DATE_KEYS.some((k) => k in over) || "model" in over || "window" in over) {
      // Spell out both the range and the comparison so the remembered dates never mix with the address.
      if (!p.has("range")) { p.set("range", props.preset); if (props.preset === "custom") { p.set("from", props.range.from); p.set("to", props.range.to); } }
      if (!p.has("compare")) p.set("compare", "previous_period");
      // Model and lookback are spelled out too (even the defaults), so a remembered one never overrides a fresh pick.
      // Kept for this person on this browser before the page changes (RememberDates in the Shell also catches every other way dates change).
      rememberDatesInBrowser(props.userId ?? null, datesFromAddress(p));
    }
    start(() => router.push(`${path}?${p.toString()}`));
  };
  // A model (or other header filter) picked inside a table's column heading changes the page the same way.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const on = (e: Event) => goRef.current((e as CustomEvent<Record<string, string | null>>).detail ?? {});
    window.addEventListener(FILTERS_EVENT, on);
    return () => window.removeEventListener(FILTERS_EVENT, on);
  }, []);
  const included = props.channels.filter((c) => c.included);
  const label = included.length === props.channels.length ? "All channels" : included.length === 0 ? "No channels" : included.length <= 2 ? included.map((c) => c.name).join(", ") : `${included.length} of ${props.channels.length}`;

  // How many of the filters behind "More filters" differ from their defaults.
  const extra = (props.compare !== "previous_period" ? 1 : 0) + (included.length !== props.channels.length ? 1 : 0) + (props.showAttribution && props.model !== "house" ? 1 : 0) + (props.showAttribution && props.window !== 30 ? 1 : 0);
  const shortLabel = included.length === props.channels.length ? "All" : included.length === 0 ? "None" : `${included.length}/${props.channels.length}`;
  // Re-fit when the width changes (window, side menu) or when what the buttons say changes.
  useIsoLayoutEffect(() => {
    fit();
    const el = bar.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    document.fonts?.ready.then(fit).catch(() => {});
    return () => ro.disconnect();
  }, [fit]);
  useIsoLayoutEffect(() => { if (!more) fit(); }, [more]); // eslint-disable-line react-hooks/exhaustive-deps
  useIsoLayoutEffect(() => { setMore(false); }, [path]);
  // Close the "More filters" panel on a click outside it (its own dropdowns open in portals, so ignore those) or Escape.
  useEffect(() => {
    if (!more) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || bar.current?.contains(t) || t.closest(".ui-pop, .ui-scrim")) return;
      setMore(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".ui-pop")) setMore(false); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [more]);
  useIsoLayoutEffect(() => { fit(); }, [fit, path, label, pending, props.preset, props.compare, props.model, props.window, props.showAttribution, props.range.from, props.range.to]);

  return (
    <div ref={bar} data-fit="0" className={`${more ? "more-open " : ""}hdr-bar flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-1)] px-4 py-2 sm:px-6`}>
      {props.lead}
      {props.ownDates
        // Pages with their own time spans (Live now, Alerts, Data quality...) don't read the header's dates, so the
        // date and comparison pickers step aside instead of offering a change that does nothing.
        ? <span className="input ui-trigger hdr-dates-off" aria-disabled="true" title={props.ownDates}><CalendarIcon /><span className="ui-long truncate">This page uses its own dates</span><span className="ui-short">Own dates</span></span>
        : <DateRangePicker preset={props.preset} range={props.range} today={props.today} go={go} />}
      <div className={`hdr-extra ${more ? "open" : ""}`}>
      {!props.ownDates && <ComparePicker compare={props.compare} compareRange={props.compareRange} range={props.range} today={props.today} go={go} />}

      <span className="hdr-sep" aria-hidden />
      <button ref={chBtn} type="button" className={`input ui-trigger ${open ? "open" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`Sales channels: ${label}`} title={`Sales channels: ${label}`} onClick={() => { if (!open) setSel(saved); setOpen(!open); }}>
        <span className="muted ui-prefix">Sales channels</span><span className="ui-long truncate font-medium">{label}</span><span className="ui-short font-medium">{shortLabel}</span><Chevron open={open} />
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
                  {props.canEdit !== false && <button type="button" className="px-1 opacity-60" aria-label={`Delete ${s.name}`} onClick={() => start(() => deleteChannelSet(s.id))}>×</button>}
                </span>
              ))}
            </div>
          </div>
        )}
        {props.canEdit === false ? <p className="muted mt-3 text-xs">These channels count for everyone, so only editors can change them.</p> : <div className="mt-3 flex items-center gap-2">
          <input className="input min-w-0 flex-1" placeholder="Save as set (optional)" aria-label="Save as set (optional)" value={setName} onChange={(e) => setSetName(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => start(async () => { if (setName) await saveChannelSet(setName, sel); await saveIncludedChannels(sel); setOpen(false); setSetName(""); router.refresh(); })}>Apply</button>
        </div>}
      </Popover>

      {props.showAttribution && (
        <>
          <Select ariaLabel="Attribution model" prefix="Model" options={MODELS} value={props.model} onChange={(v) => go({ model: v })} />
          <Select ariaLabel="Lookback" prefix="Lookback" options={WINDOWS} value={String(props.window)} onChange={(v) => go({ window: v })} />
        </>
      )}
      <CopyLink wide />
      </div>
      <button type="button" className={`input ui-trigger hdr-more ${more ? "open" : ""}`} aria-expanded={more} aria-label={`More filters${extra ? ` (${extra} changed)` : ""}`} title="Comparison, sales channels and more" onClick={() => setMore(!more)}>
        <FiltersIcon />{extra > 0 && <span className="hdr-badge">{extra}</span>}
      </button>
      <span className="hdr-trail ml-auto flex items-center gap-2">
        {pending && <span className="hdr-ghost" aria-live="polite">Loading…</span>}
        {props.trail}
      </span>
    </div>
  );
}

function FiltersIcon() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden><path d="M2 4h7M13 4h1M2 12h1M7 12h7" /><circle cx="11" cy="4" r="2" /><circle cx="5" cy="12" r="2" /></svg>;
}
