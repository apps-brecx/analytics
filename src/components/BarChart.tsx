"use client";
import { Bar, BarChart as RBarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** One-series bar chart with hover tooltip. */
export function BarChart({ data, x, y, label, height = 200, color = "var(--series-1)", fmt = "int", layout = "horizontal" }: { data: Record<string, string | number>[]; x: string; y: string; label: string; height?: number; color?: string; fmt?: "int" | "money" | "pct"; layout?: "horizontal" | "vertical" }) {
  const f = (v: number) => (fmt === "money" ? `$${Math.round(v).toLocaleString()}` : fmt === "pct" ? `${(v * 100).toFixed(1)}%` : Math.round(v).toLocaleString());
  const vertical = layout === "vertical";
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RBarChart data={data} layout={vertical ? "vertical" : "horizontal"} margin={{ top: 6, right: 12, bottom: 0, left: vertical ? 8 : 0 }} barCategoryGap={2}>
          <CartesianGrid stroke="var(--grid)" vertical={vertical} horizontal={!vertical} />
          {vertical ? (
            <>
              <XAxis type="number" tickFormatter={f} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis type="category" dataKey={x} width={170} tick={{ fill: "var(--text-primary)", fontSize: 12 }} axisLine={false} tickLine={false} />
            </>
          ) : (
            <>
              <XAxis dataKey={x} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={16} />
              <YAxis tickFormatter={f} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} axisLine={false} tickLine={false} width={48} />
            </>
          )}
          <Tooltip cursor={{ fill: "var(--grid)" }} contentStyle={{ background: "var(--surface-1)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--text-primary)" }} formatter={(v) => [f(Number(v)), label]} />
          <Bar dataKey={y} name={label} fill={color} radius={vertical ? [0, 4, 4, 0] : [4, 4, 0, 0]} isAnimationActive={false} />
        </RBarChart>
      </ResponsiveContainer>
    </div>
  );
}
