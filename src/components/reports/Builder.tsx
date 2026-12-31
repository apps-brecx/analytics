"use client";
// The chart builder: drag numbers and breakdowns into Show / Across / Split by / Filter, or ask AI to do it.
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Popover, Chevron } from "@/components/ui/Popover";
import { Select, Check } from "@/components/ui/Select";
import { TipCard } from "@/components/ui/Tip";
import { fmt } from "@/lib/format";
import { fmtRange } from "@/lib/days";
import { MODEL_LABELS, ALL_MODELS } from "@/lib/attribution";
import { autoTitle, emptySpec, fieldLabel, fits, isGrain, whyNot, type Block, type ChartSpec, type ChartType, type Filter, type Query } from "@/lib/reports/blocks";
import { DIMS, GRAINS, METRIC, METRICS, isCredited, plan, whatIs } from "@/lib/reports/catalog";
import { toCsv, type View } from "@/lib/reports/view";
import { addToList } from "@/app/actions/lists";
import { ChartView, type PointClick } from "./charts";
import { askAi, loadBehind, loadValues, useChart, type AiReply, type Ctx } from "./data";
import { compareName, useReports, useTopBar, type ProductList } from "./ctx";
import { Icon, Item, Menu, ReportItems, Toggle, downloadPng, downloadText, say, useHistory } from "./bits";
import { createPortal } from "react-dom";

type Zone = "show" | "across" | "split" | "filter";
type Drag = { kind: "metric" | "field"; key: string; from?: Zone };
const ZONES: { z: Zone; label: string; hint: string }[] = [
  { z: "show", label: "Show", hint: "Drag numbers here" }, { z: "across", label: "Across", hint: "Time or a breakdown" },
  { z: "split", label: "Split by", hint: "One line or bar per…" }, { z: "filter", label: "Filter", hint: "Only some products, channels…" },
];
const CHARTS: { k: ChartType; label: string; icon: React.ReactNode }[] = [
  { k: "line", label: "Line", icon: <path d="M3 17l5-6 4 3 7-9" /> }, { k: "area", label: "Area", icon: <path d="M3 17l5-6 4 3 7-9V19H3z" fillOpacity=".2" fill="currentColor" /> },
  { k: "bars", label: "Bars", icon: <path d="M5 19V11M10 19V5M15 19V9M20 19V13" strokeWidth="3" /> }, { k: "stacked", label: "Stacked", icon: <><path d="M6 19v-6M12 19v-9M18 19v-4" strokeWidth="4" /><path d="M6 13v-4M12 10V5M18 15v-5" strokeWidth="4" strokeOpacity=".4" /></> },
  { k: "combo", label: "Bars + line", icon: <><path d="M6 19v-6M12 19v-8M18 19v-5" strokeWidth="3" strokeOpacity=".5" /><path d="M3 9l6-3 6 4 6-6" /></> }, { k: "table", label: "Table", icon: <><rect x="3" y="5" width="18" height="14" rx="1.5" /><path d="M3 10h18M3 14.5h18M9 5v14" /></> },
  { k: "number", label: "Number", icon: <text x="12" y="16.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="currentColor" stroke="none">123</text> }, { k: "pie", label: "Pie", icon: <><circle cx="12" cy="12" r="7.5" /><path d="M12 4.5V12l6.5 3.7" /></> },
];
const METRIC_GROUPS = [...new Set(METRICS.map((m) => m.group))];
const FIELD_GROUPS = ["Time", ...new Set(DIMS.map((d) => d.group))];
const FIELDS = [...GRAINS.map((g) => ({ key: g.key as string, label: g.label, group: "Time" })), ...DIMS.map((d) => ({ key: d.key, label: d.label, group: d.group }))];
const usedDims = (q: Query) => [q.x, q.split, ...q.filters.map((f) => f.dim)].filter((d): d is string => !!d && !isGrain(d));

export type AiNote = { text: string; steps: string[]; ask: AiReply["ask"]; prev: ChartSpec | null };

export type ReportRef = { id: string; name: string };
/** What the buttons at the top of the builder do once the chart is saved: put it on Home, or in a report (null = a new one). */
export type Then = { to: "home" } | { to: "report"; id: string | null };

export function Builder({ backLabel, block, onDone, startAi, saveLabel = "Save to report", reports }: { backLabel: string; block: Block; onDone: (b: Block | null, then?: Then) => void | Promise<void>; startAi?: AiNote | null; saveLabel?: string; reports?: ReportRef[] }) {
  const { ctx, canAi } = useReports();
  const top = useTopBar();
  const h = useHistory<ChartSpec>(block.spec ?? emptySpec());
  const spec = h.now; const q = spec.q;
  const res = useChart(spec, ctx);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<Zone | null>(null);
  const [search, setSearch] = useState("");
  const [point, setPoint] = useState<PointClick | null>(null);
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  const [ai, setAi] = useState<AiNote | null>(startAi ?? null);
  const [titleEdited, setTitleEdited] = useState(!!block.spec?.title && block.spec.title !== autoTitle(block.spec));
  const [wide, setWide] = useState(block.w);
  const canvas = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const cant = saving || !q.metrics.length;
  const why = q.metrics.length ? undefined : "Put a number in Show first";
  const finish = async (then?: Then) => {
    if (cant) return;
    setSaving(true);
    try { await onDone({ ...block, kind: "chart", w: wide, spec: { ...spec, title: spec.title || autoTitle(spec) } }, then); }
    catch { say("Couldn't save. Check your connection and try again."); }
    finally { setSaving(false); }
  };
  const put = (s: ChartSpec) => h.set(titleEdited ? s : { ...s, title: autoTitle(s) });
  const setQ = (fn: (q: Query) => Query) => put({ ...spec, q: fn({ ...q, filters: q.filters.map((f) => ({ ...f, values: [...f.values], labels: f.labels ? [...f.labels] : undefined })) }) });

  const grainOf = (x: Query) => (isGrain(x.x) ? x.x : null);
  const fieldOk = (k: string) => q.metrics.every((m) => (isGrain(k) ? fits(m, k) : plan(m, [...usedDims(q), k], grainOf(q) ?? undefined).ok));
  const fieldWhy = (k: string) => { for (const m of q.metrics) { const w = isGrain(k) ? whyNot(m, usedDims(q), k) : whyNot(m, [...usedDims(q), k], grainOf(q)); if (w) return w; } return ""; };
  const metricOk = (k: string) => plan(k, usedDims(q), grainOf(q) ?? undefined).ok;
  const metricWhy = (k: string) => whyNot(k, usedDims(q), grainOf(q));

  function drop(z: Zone, d: Drag) {
    if (d.kind === "metric") {
      if (z !== "show") { say("Numbers go in Show. Breakdowns like Day or Product go in Across, Split by or Filter."); return; }
      if (!metricOk(d.key)) { say(metricWhy(d.key)); return; }
      if (q.metrics.includes(d.key)) return;
      if (q.metrics.length >= 6) { say("Up to 6 numbers on one chart. Take one off first."); return; }
      const units = new Set([...q.metrics.map((m) => METRIC.get(m)!.fmt), METRIC.get(d.key)!.fmt]);
      const nextChart: ChartType = units.size === 2 && spec.chart === "line" && q.metrics.length === 1 ? "combo" : spec.chart;
      put({ ...spec, chart: nextChart, q: { ...q, metrics: [...q.metrics, d.key] } });
      if (units.size > 2) say("Three kinds of numbers on one chart: the third is drawn to its own scale. Hover to read it.");
      return;
    }
    if (z === "show") { say(`${fieldLabel(d.key)} is a breakdown, not a number. Try Across, Split by or Filter.`); return; }
    if (!fieldOk(d.key)) { say(fieldWhy(d.key)); return; }
    if (z === "filter") {
      if (isGrain(d.key)) { say("Dates are picked at the top of the page and apply to the whole report."); return; }
      setQ((x) => { if (!x.filters.some((f) => f.dim === d.key)) x.filters.push({ dim: d.key, values: [], labels: [] }); if (d.from === "split") x.split = null; if (d.from === "across") x.x = null; return x; });
      setOpenFilter(d.key); return;
    }
    if (z === "split") {
      if (isGrain(d.key)) { say("Time goes Across. Split by takes a breakdown like Product or Sales channel."); return; }
      setQ((x) => { if (d.from === "across") x.x = q.split; x.split = d.key; if (x.x === d.key) x.x = null; return x; });
      return;
    }
    const next = { ...q, x: d.key, split: q.split === d.key ? null : d.from === "split" ? (q.x && !isGrain(q.x) ? q.x : null) : q.split };
    const chart: ChartType = !isGrain(d.key) && (spec.chart === "line" || spec.chart === "area") ? "bars" : spec.chart;
    put({ ...spec, chart, q: next });
  }
  const quickAdd = (d: Drag) => {
    if (d.kind === "metric") return drop("show", d);
    if (isGrain(d.key)) return drop("across", d);
    if (!q.split && (q.x == null || isGrain(q.x))) return drop("split", d);
    return drop("filter", d);
  };
  const remove = (z: Zone, key: string) => setQ((x) => {
    if (z === "show") x.metrics = x.metrics.filter((k) => k !== key);
    if (z === "across") x.x = null;
    if (z === "split") { x.split = null; x.combined = false; }
    if (z === "filter") x.filters = x.filters.filter((f) => f.dim !== key);
    return x;
  });

  const [busy, setBusy] = useState(false);
  async function runAi(text: string) {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const r = await askAi(text, q.metrics.length ? spec : null, "builder", ctx);
      if (r.action === "none" || (!r.spec && r.action === "chart")) { setAi({ text, steps: r.steps.length ? r.steps : [r.problems[0] ?? "Couldn't set that up. Try saying it another way, or drag the pieces in."], ask: [], prev: null }); return; }
      if (r.action === "template" || r.action === "every_chart") { setAi({ text, steps: ["That's a whole report: go back to the report or the Reports page and ask there."], ask: [], prev: null }); return; }
      const prev = spec;
      const next = r.spec!;
      setTitleEdited(false);
      h.set(next);
      setAi({ text, steps: r.steps, ask: r.ask, prev });
      if (r.dates || r.compare) top({ range: r.dates, compare: r.compare });
    } catch (e) { say((e as Error).message); } finally { setBusy(false); }
  }
  // A sentence handed over from the Reports page or a report's AI bar.
  useEffect(() => { if (startAi?.text && !startAi.steps.length) runAi(startAi.text); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function answer(dim: string, picks: { key: string; label: string }[], replace: boolean) {
    setQ((x) => {
      const f = x.filters.find((ff) => ff.dim === dim);
      const vals = replace || !f ? picks : [...(f.values.map((v, i) => ({ key: v, label: f.labels?.[i] ?? v }))), ...picks].filter((p, i, a) => a.findIndex((y) => y.key === p.key) === i);
      const nf: Filter = { dim, values: vals.map((p) => p.key), labels: vals.map((p) => p.label) };
      x.filters = f ? x.filters.map((ff) => (ff.dim === dim ? nf : ff)) : [...x.filters, nf];
      if (!x.split && vals.length > 1 && (!x.x || isGrain(x.x))) x.split = dim;
      return x;
    });
  }

  const dragStart = (d: Drag) => (e: React.DragEvent) => { e.dataTransfer.setData("text/plain", JSON.stringify(d)); e.dataTransfer.effectAllowed = "move"; setDrag(d); document.documentElement.classList.add("rb-dragging"); };
  const dragEnd = () => { setDrag(null); setOver(null); document.documentElement.classList.remove("rb-dragging"); };
  const zoneProps = (z: Zone) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(z); }, onDragLeave: () => setOver((o) => (o === z ? null : o)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); let d = drag; try { d = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { /* use state */ } if (d && d.from !== z) drop(z, d); dragEnd(); },
  });
  const okFor = (z: Zone) => !drag ? "" : drag.kind === "metric" ? (z === "show" && metricOk(drag.key) ? "ok" : "no") : z === "show" ? "no" : isGrain(drag.key) && z !== "across" ? "no" : !fieldOk(drag.key) ? "no" : "ok";

  const s = search.trim().toLowerCase();
  const found = (x: { key: string; label: string; group: string }) => !s || `${x.label} ${x.group} ${whatIs(x.key)}`.toLowerCase().includes(s);
  // Names that match come before explainers that only mention the word.
  const byName = <T extends { label: string }>(xs: T[]) => (s ? [...xs].sort((a, b) => Number(b.label.toLowerCase().includes(s)) - Number(a.label.toLowerCase().includes(s))) : xs);
  const mList = byName(METRICS.filter(found)), fList = byName(FIELDS.filter(found));
  // One list at a time; a search looks through both.
  const [tab, setTab] = useState<"numbers" | "fields">("numbers");
  const productFilter = q.filters.find((f) => f.dim === "product");
  const credited = q.metrics.some(isCredited);
  const xHead = isGrain(q.x ?? "day") ? "Date" : fieldLabel(q.x!);

  return (
    <div className="rb-builder">
      <div className="rb-bhead">
        <button className="btn rb-back" onClick={() => onDone(null)} title={`Back to ${backLabel}`}><span className="truncate">← {backLabel}</span></button>
        <h1 className="sr-only">{spec.title || "New chart"}</h1>
        <input className="rb-title-in" value={spec.title} onChange={(e) => { setTitleEdited(true); h.set({ ...spec, title: e.target.value }); }} aria-label="Chart title" placeholder="Chart title" />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button className="ui-icon-btn" disabled={!h.canUndo} onClick={h.undo} title="Undo" aria-label="Undo">{Icon.undo}</button>
          <button className="ui-icon-btn" disabled={!h.canRedo} onClick={h.redo} title="Redo" aria-label="Redo">{Icon.redo}</button>
          <button className="btn" onClick={() => onDone(null)}>Cancel</button>
          <button className="btn" disabled={cant} title={why} onClick={() => finish({ to: "home" })}>Add to Home</button>
          {reports && <Menu label={<>Add to report <Chevron /></>} btn="Add to report" title={why} disabled={cant}>{(c) => <ReportItems reports={reports} pick={(id) => { c(); finish({ to: "report", id }); }} />}</Menu>}
          <button className="btn btn-primary" disabled={cant} title={why} onClick={() => finish()}>{saving ? "Saving…" : saveLabel}</button>
        </div>
      </div>
      {canAi && <AiBar busy={busy} placeholder='Ask AI: "sales of vanilla, caramel, strawberry and pumpkin spice over the last 7 days, together and apart"' onAsk={runAi}
        examples={["sales of my 4 best sellers over the last 7 days, together and apart", "make it weekly and compare with last year", "which Meta campaigns lost money this month", "visits and conversion by device"]} />}
      {ai && <div className="rb-ai-said card">
        <div className="rb-ai-said-h"><span className="rb-ai-ic">{Icon.spark}</span><b>AI set this up from:</b> <span className="muted">&ldquo;{ai.text}&rdquo;</span>
          {ai.prev && <button className="ui-link ml-auto" onClick={() => { h.set(ai.prev!); setAi(null); say("Put the chart back the way it was."); }}>Undo this</button>}
          <button className={`ui-icon-btn ${ai.prev ? "" : "ml-auto"}`} aria-label="Dismiss" onClick={() => setAi(null)}>{Icon.x}</button></div>
        <ul className="rb-ai-steps">{ai.steps.map((x, i) => <li key={i}>{x}</li>)}</ul>
        {ai.ask.length > 0 && <AskBox ask={ai.ask} onAnswer={(dim, picks) => { answer(dim, picks, true); setAi((a) => (a ? { ...a, ask: a.ask.filter((x) => x.dim !== dim), steps: [...a.steps, `Using ${picks.map((p) => p.label).join(", ")}`] } : a)); }}
          onPick={(dim) => { setOpenFilter(dim); setAi((a) => (a ? { ...a, ask: [] } : a)); }} />}
      </div>}
      <div className="rb-cols">
        <aside className="rb-data card">
          <input className="input rb-search" placeholder="Search all data" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search numbers and breakdowns" />
          {!s && <div className="seg rb-data-tabs" role="group" aria-label="Which list">
            <button type="button" className={tab === "numbers" ? "on" : ""} aria-pressed={tab === "numbers"} onClick={() => setTab("numbers")}>Numbers</button>
            <button type="button" className={tab === "fields" ? "on" : ""} aria-pressed={tab === "fields"} onClick={() => setTab("fields")}>Break down by</button>
          </div>}
          <div className="rb-data-scroll" key={s ? "search" : tab}>
            {s && !mList.length && !fList.length && <p className="muted text-sm">Nothing called &ldquo;{search}&rdquo;.</p>}
            {(s ? mList.length > 0 : tab === "numbers") && <>
              {s && <div className="rb-head">Numbers</div>}
              {METRIC_GROUPS.map((g) => { const items = mList.filter((x) => x.group === g); if (!items.length) return null; return (
                <div key={g} className="rb-grp"><div className="rb-grp-h">{g}</div>
                  {items.map((mm) => { const ok = metricOk(mm.key); return (
                    <DataItem key={mm.key} id={mm.key} label={mm.label} used={q.metrics.includes(mm.key)} once ok={ok} why={ok ? "" : metricWhy(mm.key)} dragging={!!drag} drag={dragStart({ kind: "metric", key: mm.key })} end={dragEnd} add={() => quickAdd({ kind: "metric", key: mm.key })} />); })}
                </div>); })}
            </>}
            {(s ? fList.length > 0 : tab === "fields") && <>
              {s && <div className="rb-head">Break down by</div>}
              {FIELD_GROUPS.map((g) => { const items = fList.filter((x) => x.group === g); if (!items.length) return null; return (
                <div key={g} className="rb-grp"><div className="rb-grp-h">{g}</div>
                  {items.map((f) => { const ok = fieldOk(f.key); return (
                    <DataItem key={f.key} id={f.key} label={f.label} field used={q.x === f.key || q.split === f.key || q.filters.some((x) => x.dim === f.key)} ok={ok} why={ok ? "" : fieldWhy(f.key)} dragging={!!drag} drag={dragStart({ kind: "field", key: f.key })} end={dragEnd} add={() => quickAdd({ kind: "field", key: f.key })} />); })}
                </div>); })}
            </>}
          </div>
        </aside>

        <section className="rb-center">
          <div className="rb-zones">
            {ZONES.map(({ z, label, hint }) => (
              <div key={z} className={`rb-zone ${over === z ? "over" : ""} ${okFor(z)}`} {...zoneProps(z)}>
                <span className="rb-zone-l">{label}</span>
                <div className="rb-chips">
                  {z === "show" && q.metrics.map((k) => <Chip key={k} label={METRIC.get(k)?.label ?? k} drag={dragStart({ kind: "metric", key: k, from: "show" })} end={dragEnd} onX={() => remove("show", k)} />)}
                  {z === "across" && q.x && <AcrossChip k={q.x} drag={dragStart({ kind: "field", key: q.x, from: "across" })} end={dragEnd} onX={() => remove("across", q.x!)} onPick={(k) => { if (!q.metrics.every((m) => fits(m, k))) { say(whyNot(q.metrics.find((m) => !fits(m, k))!, [], k)); return; } setQ((x) => ({ ...x, x: k })); }} />}
                  {z === "split" && q.split && <SplitChip q={q} drag={dragStart({ kind: "field", key: q.split, from: "split" })} end={dragEnd} onX={() => remove("split", q.split!)} setQ={setQ} />}
                  {z === "filter" && q.filters.map((f) => <FilterChip key={f.dim} f={f} ctx={ctx} open={openFilter === f.dim} setOpen={(o) => setOpenFilter(o ? f.dim : null)} drag={dragStart({ kind: "field", key: f.dim, from: "filter" })} end={dragEnd} onX={() => remove("filter", f.dim)}
                    onSet={(vals) => setQ((x) => { x.filters = x.filters.map((ff) => (ff.dim === f.dim ? { ...ff, values: vals.map((v) => v.key), labels: vals.map((v) => v.label) } : ff)); if (f.dim === "product" && vals.length > 1 && !x.split && (!x.x || isGrain(x.x))) x.split = "product"; return x; })}
                    onExclude={(ex) => setQ((x) => { x.filters = x.filters.map((ff) => (ff.dim === f.dim ? { ...ff, exclude: ex || undefined } : ff)); return x; })} />)}
                  {((z === "show" && !q.metrics.length) || (z === "across" && !q.x) || (z === "split" && !q.split) || (z === "filter" && !q.filters.length)) && <span className="rb-zone-hint">{z === "across" && !q.x && q.metrics.length && spec.chart !== "number" ? "Day (until you pick)" : hint}</span>}
                </div>
              </div>))}
          </div>
          <div className="card rb-canvas" ref={canvas}>
            <div className="rb-canvas-h">
              <div className="min-w-0"><div className="rb-ctitle truncate">{spec.title || "New chart"}</div><div className="muted text-xs">{fmtRange(ctx.range)}{spec.compare && ctx.compare ? ` · vs ${fmtRange(ctx.compare)}` : ""}{productFilter?.values.length ? ` · ${productFilter.values.length} product${productFilter.values.length > 1 ? "s" : ""}` : ""}{res.loading ? " · working it out…" : ""}</div></div>
              <div className="ml-auto flex items-center gap-2">
                {res.view && <Menu label={<>Download <Chevron /></>} btn="Download" className="btn">{(c) => <>
                  <Item onClick={() => { c(); downloadText(`${spec.title || "chart"}.csv`, toCsv(res.view!, xHead)); }}>CSV (opens in Excel)</Item>
                  <Item onClick={() => { c(); downloadPng(canvas.current, spec.title || "chart"); }}>Picture (PNG)</Item></>}</Menu>}
              </div>
            </div>
            {res.error ? <div className="rb-empty rb-err" style={{ height: 240 }}>{res.error}</div>
              : !q.metrics.length ? <div className="rb-empty" style={{ height: 300 }}><span>Drag a number into <b>Show</b>, or press + beside it, to start{canAi ? ", or ask AI above" : ""}.</span></div>
              : res.view ? <div className={res.loading ? "rb-loading" : ""}><ChartView spec={spec} view={res.view} height={wide >= 8 ? 320 : 300} onPoint={(p) => setPoint(p)} compareLabel={compareName(ctx)} /></div>
              : <div className="rb-skel" style={{ height: 300 }} />}
            {res.view?.notes.map((n) => <div key={n} className="muted text-xs mt-1">{n}</div>)}
            {q.metrics.length > 0 && spec.chart !== "number" && res.view && <div className="muted text-xs mt-2">Click any point, bar or row to see the orders behind it.</div>}
          </div>
          {q.metrics.length > 0 && <Suggest spec={spec} apply={(next, why) => { put(next); say(why); }} />}
        </section>

        <aside className="rb-settings card">
          <div className="rb-head">Chart type</div>
          <div className="rb-types">{CHARTS.map((c) => <button key={c.k} className={`rb-type ${spec.chart === c.k ? "on" : ""}`} aria-pressed={spec.chart === c.k} onClick={() => put({ ...spec, chart: c.k })}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{c.icon}</svg><span>{c.label}</span></button>)}</div>
          <div className="rb-head">Options</div>
          <Toggle on={spec.compare} set={(v) => put({ ...spec, compare: v })} label={<>Compare with {compareName(ctx)}</>} />
          <Toggle on={q.combined} set={(v) => { if (!q.split) { say("Add something to Split by first, like Product. Then this adds one line for all of them together."); return; } setQ((x) => ({ ...x, combined: v })); }} label={<>Combined line {q.split ? <span className="muted">(all {q.split === "product" && productFilter?.values.length ? `${productFilter.values.length} ` : ""}{fieldLabel(q.split).toLowerCase()} values together)</span> : <span className="muted">(needs Split by)</span>}</>} />
          {spec.chart === "table" && <Toggle on={spec.totals} set={(v) => put({ ...spec, totals: v })} label="Totals row" />}
          <label className="rb-field">Show the top<Select ariaLabel="How many to show" value={String(q.topN)} onChange={(v) => setQ((x) => ({ ...x, topN: Number(v) }))} options={[{ value: "3", label: "3, the rest as Others" }, { value: "5", label: "5, the rest as Others" }, { value: "10", label: "10, the rest as Others" }, { value: "20", label: "20, the rest as Others" }, { value: "0", label: "All (up to 50)" }]} /></label>
          {credited && <label className="rb-field">Credit orders with<Select ariaLabel="Attribution model" value={q.credit?.model ?? "house"} onChange={(v) => setQ((x) => ({ ...x, credit: { model: v, window: x.credit?.window ?? 30 } }))} options={ALL_MODELS.map((m) => ({ value: m, label: m === "house" ? "Our model" : MODEL_LABELS[m] }))} /></label>}
          {credited && <label className="rb-field">Lookback<Select ariaLabel="Lookback" value={String(q.credit?.window ?? 30)} onChange={(v) => setQ((x) => ({ ...x, credit: { model: x.credit?.model ?? "house", window: Number(v) } }))} options={[1, 7, 30, 90].map((w) => ({ value: String(w), label: `${w} day${w > 1 ? "s" : ""}` }))} /></label>}
          <label className="rb-field">{reports ? "Width" : "Width in the report"}<Select ariaLabel="Width" value={String(wide)} onChange={(v) => setWide(Number(v))} options={[{ value: "3", label: "Quarter" }, { value: "4", label: "Third" }, { value: "6", label: "Half" }, { value: "8", label: "Two thirds" }, { value: "12", label: "Full width" }]} /></label>
        </aside>
      </div>
      {point && res.view && <BehindDrawer spec={spec} view={res.view} point={point} ctx={ctx} onClose={() => setPoint(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ pieces

/**
 * One number or breakdown in the data list. Pointing at it (or reaching its + with Tab) shows what it is beside the
 * list, and when it can't be used with the chart as it is, why not. On a phone, a tap on the name shows the same.
 */
function DataItem({ id, label, field, used, once, ok, why, dragging, drag, end, add }: { id: string; label: string; field?: boolean; used: boolean; once?: boolean; ok: boolean; why: string; dragging: boolean; drag: (e: React.DragEvent) => void; end: () => void; add: () => void }) {
  const row = useRef<HTMLDivElement>(null), wait = useRef(0), tipId = useId();
  const [at, setAt] = useState<{ top: number; left: number; right: number; bottom: number } | null>(null);
  const hide = () => { window.clearTimeout(wait.current); setAt(null); };
  const show = (ms: number) => { window.clearTimeout(wait.current); wait.current = window.setTimeout(() => { const r = row.current?.getBoundingClientRect(); if (r) setAt({ top: r.top, left: r.left, right: r.right, bottom: r.bottom }); }, ms); };
  useEffect(() => () => window.clearTimeout(wait.current), []);
  useEffect(() => {
    if (!at) return;
    const away = (e: Event) => { if (!row.current?.contains(e.target as Node)) hide(); };
    window.addEventListener("scroll", hide, true); document.addEventListener("pointerdown", away);
    return () => { window.removeEventListener("scroll", hide, true); document.removeEventListener("pointerdown", away); };
  }, [at]);
  const can = ok && !(once && used);
  return (
    <div ref={row} className={`rb-item ${field ? "dim" : ""} ${used ? "used" : ""} ${ok ? "" : "off"}`} draggable={can} onDragStart={(e) => { hide(); drag(e); }} onDragEnd={end}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") show(200); }} onPointerLeave={(e) => { if (e.pointerType === "mouse") hide(); }} onClick={() => show(0)}>
      <span className="rb-grip">{Icon.grip}</span><span className="rb-name">{label}</span>
      <button className="rb-add" disabled={!can} aria-label={`Add ${label}`} aria-describedby={at ? tipId : undefined} onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) show(0); }} onBlur={hide} onClick={(e) => { e.stopPropagation(); hide(); add(); }}>{Icon.plus}</button>
      {at && !dragging && <TipCard at={at} side={window.innerWidth <= 760 ? "bottom" : "right"} id={tipId} className="info-card"><b>{label}</b><span className="info-p">{whatIs(id)}</span>{why && <span className="info-p info-src">{why}</span>}</TipCard>}
    </div>
  );
}

export function AiBar({ placeholder, onAsk, examples, busy }: { placeholder: string; onAsk: (t: string) => void; examples?: string[]; busy?: boolean }) {
  const [v, setV] = useState("");
  const send = (t: string) => { if (!t.trim() || busy) return; onAsk(t); setV(""); };
  return (<div className="rb-aibar">
    <form className={`rb-aibar-f ${busy ? "busy" : ""}`} onSubmit={(e) => { e.preventDefault(); send(v); }}>
      <span className="rb-ai-ic">{Icon.spark}</span>
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label="Ask AI to build or change this" disabled={busy} />
      <button className="btn" disabled={busy || !v.trim()}>{busy ? "Building…" : "Build"}</button>
    </form>
    {examples && <div className="rb-aibar-ex">{examples.map((e) => <button key={e} type="button" className="btn" disabled={busy} onClick={() => send(e)}>{e}</button>)}</div>}
  </div>);
}

function AskBox({ ask, onAnswer, onPick }: { ask: AiReply["ask"]; onAnswer: (dim: string, picks: { key: string; label: string }[]) => void; onPick: (dim: string) => void }) {
  const [picks, setPicks] = useState<Record<number, string[]>>(() => Object.fromEntries(ask.map((a, i) => [i, a.multi ? [] : []])));
  return (<div className="rb-ask">
    {ask.map((a, i) => {
      const chosen = picks[i] ?? [];
      const toggle = (k: string) => setPicks({ ...picks, [i]: a.multi ? (chosen.includes(k) ? chosen.filter((x) => x !== k) : [...chosen, k]) : [k] });
      return (<div key={i}>
        <div><b>{a.question}</b></div>
        <div className="rb-ask-opts">{a.options.map((o) => <button key={o.key} type="button" className="btn" aria-pressed={chosen.includes(o.key)} onClick={() => toggle(o.key)}>{chosen.includes(o.key) && <Check on />}{o.label}</button>)}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="btn" disabled={!chosen.length} onClick={() => onAnswer(a.dim, a.options.filter((o) => chosen.includes(o.key)))}>Use {chosen.length || ""} {chosen.length === 1 ? "this" : "these"}</button>
          <button className="btn" onClick={() => onPick(a.dim)}>Pick them myself</button>
        </div>
      </div>);
    })}
  </div>);
}

function Chip({ label, drag, end, onX, onClick, sub }: { label: React.ReactNode; drag: (e: React.DragEvent) => void; end: () => void; onX: () => void; onClick?: () => void; sub?: React.ReactNode }) {
  return <span className="rb-chip" draggable onDragStart={drag} onDragEnd={end}><button type="button" className="rb-chip-b" onClick={onClick}>{label}{sub}{onClick && <Chevron />}</button><button type="button" className="rb-chip-x" aria-label="Remove" onClick={onX}>{Icon.x}</button></span>;
}
function AcrossChip({ k, drag, end, onX, onPick }: { k: string; drag: (e: React.DragEvent) => void; end: () => void; onX: () => void; onPick: (k: string) => void }) {
  const ref = useRef<HTMLSpanElement>(null); const [open, setOpen] = useState(false);
  return (<span ref={ref}><Chip label={fieldLabel(k)} drag={drag} end={end} onX={onX} onClick={isGrain(k) ? () => setOpen(!open) : undefined} />
    <Popover open={open} onClose={() => setOpen(false)} anchor={ref as React.RefObject<HTMLElement>} label="Group time by" className="ui-menu-pop"><div className="ui-list">{GRAINS.map((x) => <button key={x.key} className="ui-option" onClick={() => { onPick(x.key); setOpen(false); }}><span className="flex-1">{x.label}</span><Check on={x.key === k} /></button>)}</div></Popover></span>);
}
function SplitChip({ q, drag, end, onX, setQ }: { q: Query; drag: (e: React.DragEvent) => void; end: () => void; onX: () => void; setQ: (fn: (q: Query) => Query) => void }) {
  const ref = useRef<HTMLSpanElement>(null); const [open, setOpen] = useState(false);
  return (<span ref={ref}><Chip label={fieldLabel(q.split!)} sub={q.combined ? <span className="rb-chip-sub">+ combined</span> : null} drag={drag} end={end} onX={onX} onClick={() => setOpen(!open)} />
    <Popover open={open} onClose={() => setOpen(false)} anchor={ref as React.RefObject<HTMLElement>} label="Split options" className="ui-menu-pop"><div className="ui-list" style={{ minWidth: 250 }}>
      <button className="ui-option" onClick={() => setQ((x) => ({ ...x, combined: !x.combined }))}><span className="flex-1">Add a combined line</span><Check on={q.combined} /></button>
      <div className="rb-sep" />
      {[3, 5, 10, 20, 0].map((n) => <button key={n} className="ui-option" onClick={() => setQ((x) => ({ ...x, topN: n }))}><span className="flex-1">{n ? `Top ${n}, the rest as Others` : "Show all (up to 50)"}</span><Check on={q.topN === n} /></button>)}
    </div></Popover></span>);
}

function FilterChip({ f, ctx, open, setOpen, drag, end, onX, onSet, onExclude }: { f: Filter; ctx: Ctx; open: boolean; setOpen: (o: boolean) => void; drag: (e: React.DragEvent) => void; end: () => void; onX: () => void; onSet: (v: { key: string; label: string }[]) => void; onExclude: (ex: boolean) => void }) {
  const { productLists } = useReports();
  const ref = useRef<HTMLSpanElement>(null); const [s, setS] = useState("");
  const [opts, setOpts] = useState<{ key: string; label: string }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const dl = fieldLabel(f.dim);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(() => loadValues(f.dim, s, ctx).then((v) => { if (live) { setOpts(v); setErr(null); } }, (e: Error) => live && setErr(e.message)), s ? 200 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [open, s, f.dim, ctx]);
  const picked = f.values.map((v, i) => ({ key: v, label: f.labels?.[i] ?? v }));
  const shown = useMemo(() => { const have = new Set((opts ?? []).map((o) => o.key)); return [...picked.filter((p) => !have.has(p.key) && (!s || p.label.toLowerCase().includes(s.toLowerCase()))), ...(opts ?? [])]; }, [opts, f.values]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (o: { key: string; label: string }) => onSet(f.values.includes(o.key) ? picked.filter((p) => p.key !== o.key) : [...picked, o]);
  const label = f.values.length === 0 ? `${dl}: pick…` : `${dl}${f.exclude ? " not" : ""}: ${f.values.length === 1 ? picked[0].label : `${f.values.length} picked`}`;
  return (<span ref={ref}><Chip label={<span className="truncate rb-chip-t">{label}</span>} drag={drag} end={end} onX={onX} onClick={() => setOpen(!open)} />
    <Popover open={open} onClose={() => setOpen(false)} anchor={ref as React.RefObject<HTMLElement>} label={`Filter ${dl}`} className="ui-menu-pop rb-fpop">
      <div className="ui-list" style={{ width: 360, maxWidth: "90vw" }}>
        <input className="input" autoFocus placeholder={`Search ${dl.toLowerCase()}`} value={s} onChange={(e) => setS(e.target.value)} style={{ margin: "2px 4px 6px", width: "calc(100% - 8px)" }} />
        {f.dim === "product" && !s && productLists.length > 0 && <><div className="rb-grp-h" style={{ padding: "2px 10px" }}>Your saved product lists</div>{productLists.map((l: ProductList) => <button key={l.id} className="ui-option" onClick={() => onSet(l.values.map((v, i) => ({ key: v, label: l.labels[i] ?? v })))}><span className="flex-1">{l.name}</span><span className="muted text-xs">{l.values.length}</span></button>)}<div className="rb-sep" /></>}
        <div className="rb-fvals">
          {err ? <div className="rb-err px-3 py-2">{err}</div> : opts == null ? <div className="muted px-3 py-2 text-xs">Loading…</div> : !shown.length ? <div className="muted px-3 py-2 text-xs">Nothing matches.</div>
            : shown.map((o) => <button key={o.key} className="ui-option" aria-pressed={f.values.includes(o.key)} onClick={() => toggle(o)}><span className="ui-check-box"><Check on={f.values.includes(o.key)} /></span><span className="flex-1 truncate" title={o.label}>{o.label}</span></button>)}
        </div>
        <div className="rb-fpop-foot">
          <span className="muted text-xs">{f.values.length} picked</span>
          <button className="ui-link text-xs" onClick={() => onExclude(!f.exclude)}>{f.exclude ? "Show only these" : "Leave these out"}</button>
          <button className="ui-link" onClick={() => onSet([])}>Clear</button>
          <button className="btn" onClick={() => setOpen(false)}>Done</button>
        </div>
      </div>
    </Popover></span>);
}

function Suggest({ spec, apply }: { spec: ChartSpec; apply: (s: ChartSpec, why: string) => void }) {
  const q = spec.q; const out: { label: string; s: ChartSpec }[] = [];
  const all = (d: string) => q.metrics.every((m) => plan(m, [...usedDims(q), d]).ok);
  if (q.split && !q.combined) out.push({ label: "Add a combined line", s: { ...spec, q: { ...q, combined: true } } });
  if ((q.x ?? "day") === "day" && spec.chart !== "number" && q.metrics.every((m) => fits(m, "week"))) out.push({ label: "Show by week", s: { ...spec, q: { ...q, x: "week" } } });
  if (!spec.compare) out.push({ label: "Compare with before", s: { ...spec, compare: true } });
  if (!q.split) for (const [d, l] of [["salesChannel", "sales channel"], ["platform", "ad platform"], ["device", "device"], ["customerType", "new vs returning"]] as const) if (all(d) && q.x !== d) { out.push({ label: `Split by ${l}`, s: { ...spec, q: { ...q, split: d, topN: 5 } } }); break; }
  if (plan("grossProfit", usedDims(q)).ok && !q.metrics.includes("grossProfit") && q.metrics[0] === "netSales" && q.metrics.length < 3) out.push({ label: "Add gross profit", s: { ...spec, q: { ...q, metrics: [...q.metrics, "grossProfit"] } } });
  if (spec.chart !== "table") out.push({ label: "See it as a table", s: { ...spec, chart: "table" } });
  return <div className="rb-suggest"><span className="rb-ai-ic">{Icon.spark}</span><span className="muted">Try next:</span>{out.slice(0, 4).map((o) => <button key={o.label} className="btn" onClick={() => apply({ ...o.s, title: autoTitle(o.s) }, `${o.label}. Undo with the arrow at the top.`)}>{o.label}</button>)}</div>;
}

// ------------------------------------------------------------------ the orders or visits behind a point

export function BehindDrawer({ spec, view, point, ctx, onClose }: { spec: ChartSpec; view: View; point: PointClick; ctx: Ctx; onClose: () => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadBehind>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { loadBehind(spec, ctx, point.x, point.split).then(setData, (e: Error) => setErr(e.message)); }, [spec, ctx, point]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const pf = spec.q.filters.find((f) => f.dim === "product" && f.values.length);
  const at = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  async function saveList() {
    if (!data || data.kind !== "orders") return;
    setSaving(true);
    const r = await addToList({ kind: "order", newName: `${spec.title || "Report"}: ${point.label}`.slice(0, 60), ids: data.rows.map((o) => o.id) });
    setSaving(false);
    say(r.ok ? `Saved ${r.added} orders as a list. It's on the Lists page.` : r.error);
  }
  return createPortal(<div className="rb-scrim side" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><aside className="rb-drawer card" aria-label="Behind this point">
    <div className="panel-head"><div><h2 className="section">Behind this point</h2><div className="muted text-xs">{point.label}{pf ? ` · ${pf.values.length} product${pf.values.length > 1 ? "s" : ""}` : ""}</div></div><button className="ui-icon-btn" aria-label="Close" onClick={onClose}>{Icon.x}</button></div>
    <div className="panel-body space-y-3">
      <div className="rb-kv">{view.series.slice(0, 4).map((x) => <div key={x.id}><span className="muted">{x.label}</span><b className="tabular">{fmt(x.values[point.i], x.fmt)}</b></div>)}</div>
      {err ? <div className="rb-err">{err}</div> : !data ? <div className="rb-skel" style={{ height: 180 }} />
        : data.kind === "none" ? <div className="muted text-sm">{data.why}</div>
        : data.kind === "orders" ? <>
          <div className="muted text-xs">{data.total.toLocaleString()} order{data.total === 1 ? "" : "s"} placed{data.total > data.rows.length ? ` · newest ${data.rows.length} shown` : ""}. Returns on other days count where they happened.</div>
          {data.rows.length > 0 ? <div className="rb-orders">{data.rows.map((o) => <Link key={o.id} href={`/orders/${o.id}`} className="rb-order"><b>{o.name}</b><span className="muted truncate">{at(o.at)} · {o.isNew ? "new customer" : "returning"} · {o.channel}</span><span className="tabular">{fmt(o.total, "money")}</span></Link>)}</div> : <div className="muted text-sm">No orders here.</div>}
          {data.rows.length > 0 && <div className="flex flex-wrap gap-2"><button className="btn" disabled={saving} onClick={saveList}>{saving ? "Saving…" : `Save ${data.rows.length < data.total ? `these ${data.rows.length}` : "them"} as a list`}</button></div>}
        </>
        : <>
          <div className="muted text-xs">{data.total.toLocaleString()} visit{data.total === 1 ? "" : "s"}{data.total > data.rows.length ? ` · newest ${data.rows.length} shown` : ""}.</div>
          {data.rows.length > 0 ? <div className="rb-orders">{data.rows.map((v) => <Link key={v.id} href={`/site/sessions/${v.id}`} className="rb-order"><b>{v.bought ? "Bought" : "Visit"}</b><span className="muted truncate">{at(v.at)} · {v.device ?? "?"} · {v.source} · {v.landing ?? ""}</span><span className="muted">Watch</span></Link>)}</div> : <div className="muted text-sm">No visits here.</div>}
        </>}
    </div></aside></div>, document.body);
}
