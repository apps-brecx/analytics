"use client";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Fmt } from "@/lib/metrics";
import { fmt as format } from "@/lib/format";

export type ChartLine = { key: string; label: string; values: number[] };
const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];

function tick(v: number, f: Fmt) {
  if (f === "money") return Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : `$${Math.round(v)}`;
  if (f === "pct") return `${(v * 100).toFixed(0)}%`;
  if (f === "ratio") return `${v.toFixed(1)}x`;
  return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v * 10) / 10);
}

/** Day-by-day lines or bars on one axis (all series share a unit). Clicking a day calls `onDay`. */
export function HomeChart({ days, lines, unit, style, height, onDay }: {
  days: string[]; lines: ChartLine[]; unit: Fmt; style: "line" | "bars"; height: number; onDay?: (day: string) => void;
}) {
  const data = days.map((day, i) => Object.fromEntries([["day", day], ...lines.map((l) => [l.key, l.values[i] ?? 0])]));
  return (
    <div style={{ height }} className={onDay ? "cursor-pointer" : undefined}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barCategoryGap={lines.length > 1 ? 3 : 2}
          onClick={(s) => { const d = typeof s?.activeLabel === "string" ? s.activeLabel : null; if (d && onDay) onDay(d); }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="day" tickFormatter={(d: string) => String(d).slice(5)} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis tickFormatter={(v: number) => tick(v, unit)} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} width={52} />
          <Tooltip
            cursor={style === "bars" ? { fill: "var(--grid)" } : { stroke: "var(--text-secondary)", strokeDasharray: "3 3" }}
            contentStyle={{ background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, color: "var(--text-primary)" }}
            formatter={(v, name) => [format(Number(v), unit), name]}
          />
          {lines.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} iconType={style === "bars" ? "square" : "plainline"} />}
          {lines.map((l, i) => style === "bars"
            ? <Bar key={l.key} dataKey={l.key} name={l.label} fill={COLORS[i % COLORS.length]} radius={[2, 2, 0, 0]} isAnimationActive={false} />
            : <Line key={l.key} type="monotone" dataKey={l.key} name={l.label} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface-1)" }} />)}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
