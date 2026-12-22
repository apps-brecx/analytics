"use client";
// Draws one chart block: lines, area, bars, stacked bars, bars + line, a table, number tiles or a pie.
import React, { useMemo, useState } from "react";
import { Area, Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { delta, fmt } from "@/lib/format";
import { effective, fieldLabel, type ChartSpec } from "@/lib/reports/blocks";
import type { Fmt } from "@/lib/reports/catalog";
import type { View, ViewSeries } from "@/lib/reports/view";

export const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)", "var(--series-7)", "var(--series-8)"];
const tipStyle = { background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, color: "var(--text-primary)" };
const axis = { tick: { fill: "var(--text-secondary)", fontSize: 11 }, axisLine: false, tickLine: false, width: 56 } as const;
const RATE = new Set<Fmt>(["pct", "ratio", "num", "duration"]);

function tick(v: number, f: Fmt) {
  if (f === "money") { const a = Math.abs(v), s = v < 0 ? "−" : ""; return a >= 1000 ? `${s}$${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}k` : `${s}$${Math.round(a)}`; }
  if (f === "pct") return `${(v * 100).toFixed(Math.abs(v) < 0.1 ? 1 : 0)}%`;
  if (f === "ratio") return `${v.toFixed(1)}x`;
  if (f === "duration") return `${Math.round(v)}s`;
  return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v * 10) / 10);
}

export function colorOf(v: View, i: number) {
  const s = v.series[i];
  if (s.combined) return "var(--text-primary)";
  if (s.others) return "var(--border-strong)";
  const plain = v.series.slice(0, i).filter((x) => !x.combined && !x.others).length;
  return COLORS[plain % COLORS.length];
}

export function Change({ v, good }: { v: number | null; good?: "up" | "down" | "neutral" }) {
  if (v == null) return <span className="muted">–</span>;
  const up = v >= 0; const nice = good === "down" ? !up : up;
  return <span className={`rb-chg ${Math.abs(v) < 0.005 || good === "neutral" ? "" : nice ? "good" : "bad"}`}>{up ? "▲" : "▼"} {Math.abs(v * 100).toFixed(1)}%</span>;
}

export type PointClick = { i: number; label: string; x: string; split: string | null };

export function ChartView({ spec, view, height = 280, onPoint, compareLabel }: { spec: ChartSpec; view: View; height?: number; onPoint?: (p: PointClick) => void; compareLabel?: string }) {
  if (!view.series.length) return <div className="rb-empty" style={{ height }}>Drag a number into <b>Show</b> to start, or ask AI above.</div>;
  if (spec.chart === "number") return <Tiles view={view} compare={spec.compare} compareLabel={compareLabel} title={spec.title} />;
  if (spec.chart === "table") return <TableView spec={spec} view={view} onPoint={onPoint} />;
  if (spec.chart === "pie") return <PieView spec={spec} view={view} height={height} />;
  if (!view.labels.length) return <div className="rb-empty" style={{ height }}>Nothing in these dates.</div>;
  return <XY spec={spec} view={view} height={height} onPoint={onPoint} />;
}

const round = (v: number | null) => (v != null && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);

function XY({ spec, view, height, onPoint }: { spec: ChartSpec; view: View; height: number; onPoint?: (p: PointClick) => void }) {
  const units = [...new Set(view.series.map((s) => s.fmt))];
  const kind = spec.chart;
  // Stacked bars: one dashed "before" line for the whole stack (a line per piece wouldn't stack and reads wrong).
  const stackPrev = spec.compare && kind === "stacked" && view.series.length > 1 && units.length === 1 && view.across?.kind === "time" && view.series.every((s) => s.combined || s.prev);
  const showPrev = !stackPrev && spec.compare && view.series.length <= 4 && !!view.series[0].prev && view.across?.kind === "time";
  const stacked = view.series.filter((s) => !s.combined);
  const data = view.labels.map((l, i) => Object.fromEntries([["x", l], ...view.series.flatMap((s) => [[s.id, round(s.values[i])], ...(showPrev && s.prev ? [[`${s.id}~p`, round(s.prev[i])]] : [])]),
    ...(stackPrev ? [["~total~p", round(stacked.reduce((a, s) => a + (s.prev?.[i] ?? 0), 0))]] : [])]));
  const many = view.labels.length > 14;
  // A day where a little more was returned than sold dips just below $0; rounding the axis to even steps would
  // then add a big empty band below zero (e.g. down to -$750 for a -$20 day). Keep the axis at 0 when the dip is
  // tiny next to the top; the tooltip still shows the exact number.
  const floor = (u: string) => {
    const vals = view.series.filter((s) => s.fmt === u).flatMap((s) => s.values).filter((v): v is number => v != null && Number.isFinite(v));
    const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    return lo < 0 && -lo < hi * 0.05 ? { domain: [0, "auto"] as [number, string], allowDataOverflow: true } : {};
  };
  const click = (s: { activeTooltipIndex?: number | string | null } | null) => {
    const i = Number(s?.activeTooltipIndex);
    if (onPoint && Number.isFinite(i) && view.keys[i] != null) onPoint({ i, label: view.labels[i], x: view.keys[i], split: null });
  };
  return (
    <div style={{ height }} className={onPoint ? "cursor-pointer" : ""}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: units.length > 1 ? 4 : 18, bottom: 0, left: 0 }} barCategoryGap={view.series.length > 1 ? 4 : 3} onClick={click as never}>
          <CartesianGrid stroke="var(--grid)" vertical={false} yAxisId={units[0]} />
          <XAxis dataKey="x" padding={{ left: 12, right: 12 }} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={many ? 24 : 4} interval={many ? "preserveStartEnd" : 0}
            tickFormatter={(v: string) => (v.length > 18 ? `${v.slice(0, 16)}…` : v)} />
          {units.map((u, i) => <YAxis key={u} yAxisId={u} orientation={i === 1 ? "right" : "left"} hide={i > 1} tickFormatter={(v: number) => tick(v, u)} {...floor(u)} {...axis} />)}
          <Tooltip cursor={kind === "bars" || kind === "stacked" || kind === "combo" ? { fill: "var(--grid)" } : { stroke: "var(--text-secondary)", strokeDasharray: "3 3" }} contentStyle={tipStyle}
            formatter={((v: unknown, name: unknown, item: { dataKey?: unknown }) => { const id = String(item?.dataKey ?? "").replace("~p", ""); const s = view.series.find((x) => x.id === id); return [fmt(Number(v), s?.fmt ?? "money"), name]; }) as never} />
          {(view.series.length > 1 || showPrev) && <Legend itemSorter={null as never} wrapperStyle={{ fontSize: 12 }} iconType={kind === "bars" || kind === "stacked" ? "square" : "plainline"} />}
          {view.series.map((s, i) => {
            const u = s.fmt; const c = colorOf(view, i);
            const asBar = kind === "bars" || kind === "stacked" || (kind === "combo" && (units.length > 1 ? s.fmt === units[0] : i === 0));
            const els: React.ReactNode[] = [];
            if (asBar) els.push(<Bar key={s.id} yAxisId={u} dataKey={s.id} name={s.label} fill={c} stackId={kind === "stacked" && !s.combined ? "st" : undefined} radius={kind === "stacked" ? 0 : [2, 2, 0, 0]} isAnimationActive={false} />);
            else if (kind === "area" && !s.combined) els.push(<Area key={s.id} yAxisId={u} type="monotone" dataKey={s.id} name={s.label} stroke={c} fill={c} fillOpacity={0.12} strokeWidth={2} isAnimationActive={false} connectNulls />);
            else els.push(<Line key={s.id} yAxisId={u} type="monotone" dataKey={s.id} name={s.label} stroke={c} strokeWidth={s.combined ? 2.5 : 2} strokeDasharray={s.combined ? "6 4" : undefined} dot={view.labels.length <= 8 ? { r: 3, strokeWidth: 0, fill: c } : false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface-1)" }} isAnimationActive={false} connectNulls />);
            if (showPrev && s.prev) els.push(<Line key={`${s.id}p`} yAxisId={u} type="monotone" dataKey={`${s.id}~p`} name={`${s.label} (before)`} stroke={c} strokeOpacity={0.45} strokeWidth={1.5} strokeDasharray="3 3" dot={false} isAnimationActive={false} legendType="plainline" connectNulls />);
            return els;
          })}
          {stackPrev && <Line key="totalp" yAxisId={units[0]} type="monotone" dataKey="~total~p" name="All together (before)" stroke="var(--text-secondary)" strokeOpacity={0.6} strokeWidth={1.5} strokeDasharray="3 3" dot={false} isAnimationActive={false} legendType="plainline" connectNulls />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function Tiles({ view, compare, compareLabel, title }: { view: View; compare: boolean; compareLabel?: string; title?: string }) {
  return (
    <div className="rb-tiles">
      {view.series.slice(0, 12).map((s) => (
        <div key={s.id} className="rb-tile">
          {!(view.series.length === 1 && title) && <div className="muted rb-tile-l">{s.label}</div>}
          <div className="rb-tile-v tabular">{fmt(s.total, s.fmt)}</div>
          {compare && s.prevTotal != null && <div className="rb-tile-c"><Change v={delta(s.total ?? 0, s.prevTotal)} good={s.good} /> <span className="muted">vs {compareLabel ?? "before"} ({fmt(s.prevTotal, s.fmt)})</span></div>}
        </div>))}
    </div>
  );
}

function PieView({ spec, view, height }: { spec: ChartSpec; view: View; height: number }) {
  const first = view.series[0];
  const q = effective(spec);
  if (RATE.has(first.fmt)) return <div className="rb-empty" style={{ height }}>{`A pie shows parts of a whole, and ${first.label} is a rate. Try bars instead.`}</div>;
  if (!q.split && (!q.x || view.across?.kind === "time")) return <div className="rb-empty" style={{ height }}>A pie needs a breakdown, like Product or Sales channel, in Split by.</div>;
  const parts = q.split ? view.series.filter((s) => s.metric === first.metric && !s.combined).map((s) => ({ name: s.label, v: s.total ?? 0 })) : view.labels.map((l, i) => ({ name: l, v: first.values[i] ?? 0 }));
  const pos = parts.filter((p) => p.v > 0);
  const slices = pos.length > 6 ? [...pos.slice(0, 5), { name: `Others (${pos.length - 5})`, v: pos.slice(5).reduce((a, p) => a + p.v, 0) }] : pos;
  const tot = slices.reduce((a, p) => a + p.v, 0) || 1;
  return (
    <div className="rb-pie" style={{ height }}>
      <ResponsiveContainer width="55%" height="100%">
        <PieChart><Pie data={slices} dataKey="v" nameKey="name" innerRadius="55%" outerRadius="90%" isAnimationActive={false} stroke="var(--surface-1)">{slices.map((s, i) => <Cell key={i} fill={s.name.startsWith("Others") ? "var(--border-strong)" : COLORS[i]} />)}</Pie>
          <Tooltip contentStyle={tipStyle} formatter={((v: unknown, n: unknown) => [`${fmt(Number(v), first.fmt)} (${((Number(v) / tot) * 100).toFixed(1)}%)`, n]) as never} /></PieChart>
      </ResponsiveContainer>
      <ul className="rb-pie-key">{slices.map((p, i) => <li key={p.name}><i style={{ background: p.name.startsWith("Others") ? "var(--border-strong)" : COLORS[i] }} /><span className="truncate">{p.name}</span><b className="tabular">{((p.v / tot) * 100).toFixed(0)}%</b></li>)}</ul>
    </div>
  );
}

const TIME_HEAD: Record<string, string> = { day: "Date", week: "Week", month: "Month", hour: "Hour", weekday: "Day of week" };

function TableView({ spec, view, onPoint }: { spec: ChartSpec; view: View; onPoint?: (p: PointClick) => void }) {
  const cols = view.series;
  const [sort, setSort] = useState<{ col: number; asc: boolean }>(() => {
    if (!spec.sortAsc) return { col: view.across?.kind === "dim" ? 0 : -1, asc: false };
    const i = cols.findIndex((x) => x.metric === "roas" || x.metric === "profitAfterAds" || x.metric === "contribution");
    return { col: i >= 0 ? i : 0, asc: true };
  });
  const rows = useMemo(() => {
    const r = view.labels.map((l, i) => ({ l, i, v: cols.map((s) => s.values[i]), p: cols.map((s) => s.prev?.[i] ?? null) }));
    if (sort.col >= 0) r.sort((a, b) => (sort.asc ? 1 : -1) * ((a.v[sort.col] ?? -Infinity) - (b.v[sort.col] ?? -Infinity)));
    else if (sort.col === -2) r.sort((a, b) => (sort.asc ? 1 : -1) * a.l.localeCompare(b.l));
    return r;
  }, [view, sort, cols]);
  const head = (i: number, label: string) => <th className={`rb-th ${i >= 0 ? "num" : ""}`} onClick={() => setSort((s) => ({ col: i, asc: s.col === i ? !s.asc : i === -2 }))}>{label}{sort.col === i ? (sort.asc ? " ▲" : " ▼") : ""}</th>;
  const showChg = spec.compare && cols.length <= 3 && !!cols[0]?.prev;
  const first = view.across?.kind === "dim" ? view.across.label : view.across?.kind === "time" ? TIME_HEAD[view.across.grain] : "";
  const q = effective(spec);
  return (
    <div className="rb-table-wrap">
      <table className="rb-table" data-nosort>
        <thead><tr>{head(-2, first || (q.x ? fieldLabel(q.x) : ""))}{cols.map((s, i) => <React.Fragment key={s.id}>{head(i, s.label)}{showChg && <th className="rb-th num muted">Change</th>}</React.Fragment>)}</tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={`${r.i}`} onClick={() => onPoint?.({ i: r.i, label: r.l, x: view.keys[r.i], split: null })} className={onPoint ? "rb-click" : ""}>
            <td className="rb-td-name" title={r.l}>{r.l}</td>
            {cols.map((s, j) => <React.Fragment key={s.id}><td className="num tabular">{fmt(r.v[j], s.fmt)}</td>{showChg && <td className="num"><Change v={delta(r.v[j] ?? 0, r.p[j])} good={s.good} /></td>}</React.Fragment>)}
          </tr>))}
        </tbody>
        {spec.totals && view.labels.length > 1 && <tfoot><tr><td className="rb-td-name">Total</td>{cols.map((s) => <React.Fragment key={s.id}><td className="num tabular">{fmt(s.total, s.fmt)}</td>{showChg && <td className="num"><Change v={delta(s.total ?? 0, s.prevTotal)} good={s.good} /></td>}</React.Fragment>)}</tr></tfoot>}
      </table>
    </div>
  );
}

export type { ViewSeries };
