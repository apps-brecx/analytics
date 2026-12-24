"use client";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Fmt } from "@/lib/metrics";
import { fmt as format } from "@/lib/format";
import { pointLabel } from "@/lib/days";

export type ChartLine = { key: string; label: string; values: number[]; fmt: Fmt };
export const SERIES_COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)", "var(--series-7)", "var(--series-8)"];

function tick(v: number, f: Fmt) {
  if (f === "money") { const a = Math.abs(v), sign = v < 0 ? "−" : ""; return a >= 1000 ? `${sign}$${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}k` : `${sign}$${Math.round(a)}`; }
  if (f === "pct") return `${(v * 100).toFixed(0)}%`;
  if (f === "ratio") return `${v.toFixed(1)}x`;
  return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v * 10) / 10);
}

/**
 * Day-by-day (or, for a one-day range, hour-by-hour) lines or bars. Lines can mix units: the first unit gets the scale on the left, the second the scale on
 * the right, and any further unit is drawn to its own scale without numbers on the side (pointing at a day shows
 * every real value). `colors` keeps each line's colour the same as in the picker. Clicking a day calls `onDay`.
 * Points after `until` (hours still to come today) are left empty rather than drawn as zero.
 */
export function HomeChart({ days, lines, style, height, onDay, colors, by = "day", until }: {
  days: string[]; lines: ChartLine[]; style: "line" | "bars"; height: number | string; onDay?: (day: string) => void; colors?: string[];
  by?: "day" | "hour"; until?: number;
}) {
  const last = until ?? days.length - 1;
  const data = days.map((day, i) => Object.fromEntries([["day", day], ...lines.map((l) => [l.key, i > last ? null : l.values[i] ?? 0])]));
  const dots = by === "day" && days.length <= 3;
  const units = [...new Set(lines.map((l) => l.fmt))];
  if (!units.length) units.push("money");
  const unitOf = new Map(lines.map((l) => [l.key, l.fmt]));
  const color = (i: number) => colors?.[i] ?? SERIES_COLORS[i % SERIES_COLORS.length];
  const axis = { tick: { fill: "var(--text-secondary)", fontSize: 11 }, axisLine: false, tickLine: false, width: 52 } as const;
  return (
    <div style={{ height }} className={onDay ? "cursor-pointer" : undefined}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: units.length > 1 ? 4 : 12, bottom: 0, left: 0 }} barCategoryGap={lines.length > 1 ? 3 : 2}
          onClick={(s) => { const d = typeof s?.activeLabel === "string" ? s.activeLabel : null; if (d && onDay) onDay(d); }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} yAxisId={units[0]} />
          <XAxis dataKey="day" tickFormatter={(d: string) => pointLabel(String(d), by)} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
          {units.map((u, i) => (
            <YAxis key={u} yAxisId={u} orientation={i === 1 ? "right" : "left"} hide={i > 1} tickFormatter={(v: number) => tick(v, u)} {...axis} />
          ))}
          <Tooltip
            cursor={style === "bars" ? { fill: "var(--grid)" } : { stroke: "var(--text-secondary)", strokeDasharray: "3 3" }}
            contentStyle={{ background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, color: "var(--text-primary)" }}
            labelFormatter={(d) => pointLabel(String(d), by, true)}
            formatter={(v, name, item) => [format(Number(v), unitOf.get(String(item?.dataKey)) ?? "money"), name]}
          />
          {lines.length > 1 && <Legend itemSorter={null} wrapperStyle={{ fontSize: 12 }} iconType={style === "bars" ? "square" : "plainline"} />}
          {lines.map((l, i) => style === "bars"
            ? <Bar key={l.key} yAxisId={l.fmt} dataKey={l.key} name={l.label} fill={color(i)} radius={[2, 2, 0, 0]} isAnimationActive={false} />
            : <Line key={l.key} yAxisId={l.fmt} type="monotone" dataKey={l.key} name={l.label} stroke={color(i)} strokeWidth={2} dot={dots ? { r: 3, strokeWidth: 0, fill: color(i) } : false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface-1)" }} />)}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
