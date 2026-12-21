"use client";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { pointLabel } from "@/lib/days";
import { niceTicks } from "@/lib/nice-ticks";

export type Series = { key: string; label: string; color: string };

const short = (v: number) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : `$${Math.round(v)}`);

/** Daily lines on ONE axis, crosshair tooltip, legend. */
/** `fmt="price"` is for small money amounts such as a price per unit: cents are shown. */
export function TrendChart({ data, series, height = 260, fmt = "money" }: { data: Record<string, number | string>[]; series: Series[]; height?: number; fmt?: "money" | "int" | "pct" | "price" }) {
  const tick = (v: number) => (fmt === "money" ? short(v) : fmt === "price" ? `$${v.toFixed(v >= 100 ? 0 : 2)}` : fmt === "pct" ? `${(v * 100).toFixed(0)}%` : v.toLocaleString());
  const tip = (v: number) => (fmt === "money" ? `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : fmt === "price" ? `$${v.toFixed(2)}` : fmt === "pct" ? `${(v * 100).toFixed(1)}%` : v.toLocaleString());
  const values = data.flatMap((d) => series.map((s) => Number(d[s.key]))).filter((v) => Number.isFinite(v));
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="day" tickFormatter={(d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? pointLabel(String(d)) : String(d))} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis ticks={ticks} domain={[ticks[0], ticks[ticks.length - 1]]} tickFormatter={tick} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
          <Tooltip
            cursor={{ stroke: "var(--text-secondary)", strokeDasharray: "3 3" }}
            contentStyle={{ background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, color: "var(--text-primary)" }}
            formatter={(v, name) => [tip(Number(v)), name]}
          />
          {series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} iconType="plainline" />}
          {series.map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface-1)" }} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
