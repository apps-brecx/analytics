// What a saved report holds: blocks (a chart or table, a note, a section title) on a 12-column grid. A chart block
// keeps what the builder shows (the drop zones and options); toEngine turns it into the engine's report description.
// Browser-safe: the builder, the server actions, emails and share links all read blocks through this file.
import { z } from "zod";
import { DIM, GRAINS, METRIC, plan, type Grain } from "./catalog";
import type { ReportSpecInput } from "./spec";

export const CHART_TYPES = ["line", "area", "bars", "stacked", "combo", "table", "number", "pie"] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const isGrain = (k: string | null | undefined): k is Grain => !!k && GRAINS.some((g) => g.key === k);

const Filter = z.object({
  dim: z.string().max(40), values: z.array(z.string().max(300)).max(200),
  labels: z.array(z.string().max(300)).max(200).optional(), exclude: z.boolean().optional(),
});
export const Query = z.object({
  metrics: z.array(z.string().max(60)).max(8),
  x: z.string().max(40).nullable(),
  split: z.string().max(40).nullable(),
  filters: z.array(Filter).max(10),
  topN: z.number().int().min(0).max(50),
  combined: z.boolean(),
  credit: z.object({ model: z.string().max(40), window: z.number().int().min(1).max(90) }).optional(),
});
export const ChartSpec = z.object({
  title: z.string().max(200), q: Query, chart: z.enum(CHART_TYPES), compare: z.boolean(), totals: z.boolean(), sortAsc: z.boolean().optional(),
});
export const Block = z.object({
  id: z.string().max(40), kind: z.enum(["chart", "text", "heading"]), w: z.number().int().min(2).max(12),
  spec: ChartSpec.optional(), text: z.string().max(4000).optional(),
});
export const Blocks = z.array(Block).max(40);
export type Query = z.infer<typeof Query>;
export type ChartSpec = z.infer<typeof ChartSpec>;
export type Block = z.infer<typeof Block>;
export type Filter = z.infer<typeof Filter>;

export const emptyQuery = (): Query => ({ metrics: [], x: null, split: null, filters: [], topN: 10, combined: false });
export const emptySpec = (): ChartSpec => ({ title: "", q: emptyQuery(), chart: "line", compare: false, totals: true });

/** The bottom axis a chart really uses: a number tile needs none; bars, tables and pies show a split across the bottom. */
export function effective(spec: ChartSpec): Query {
  const q = spec.q;
  if (spec.chart === "number") return { ...q, x: null };
  if (!q.x && q.split && ["bars", "table", "pie"].includes(spec.chart)) return { ...q, x: q.split, split: null };
  if (!q.x && spec.chart !== "pie") return { ...q, x: "day" };
  return q;
}

/** The engine's report description for a chart block (filters still being picked are left out). */
export function toEngine(spec: ChartSpec): ReportSpecInput {
  const q = effective(spec);
  return {
    metrics: q.metrics,
    across: q.x ? (isGrain(q.x) ? { time: q.x } : { dim: q.x }) : null,
    split: q.split,
    filters: q.filters.filter((f) => f.values.length).map((f) => ({ dim: f.dim, values: f.values, exclude: f.exclude })),
    top: q.topN || 50,
    combined: q.combined && !!q.split,
    ...(q.credit ? { credit: q.credit } : {}),
  };
}

export const fieldLabel = (k: string) => GRAINS.find((g) => g.key === k)?.label ?? DIM.get(k)?.label ?? k;

/** Can this number be shown with this breakdown (time buckets included)? */
export function fits(metric: string, dim: string): boolean {
  return isGrain(dim) ? plan(metric, [], dim).ok : plan(metric, [dim]).ok;
}
export function whyNot(metric: string, dims: string[], grain?: string | null): string {
  const p = plan(metric, dims.filter((d) => !isGrain(d)), isGrain(grain) ? grain : undefined);
  return p.ok ? "" : p.why;
}

const lc = (s: string) => s.replace(/^[A-Z][a-z]/, (m) => m.toLowerCase());
/** A plain title from what the chart shows, e.g. "Net sales by day, by product". */
export function autoTitle(spec: ChartSpec): string {
  const q = spec.q;
  if (!q.metrics.length) return "";
  const names = q.metrics.map((k) => METRIC.get(k)?.label ?? k);
  let t = names.length > 2 ? `${names.slice(0, -1).join(", ")} and ${lc(names.at(-1)!)}` : names.map((n, i) => (i ? lc(n) : n)).join(" and ");
  const pf = q.filters.find((f) => f.dim === "product" && f.values.length);
  if (pf && pf.values.length <= 4) t += pf.values.length === 1 ? `: ${pf.labels?.[0] ?? "1 product"}` : `: ${pf.values.length} products`;
  const x = spec.chart === "number" ? null : q.x;
  if (x && x !== "day") t += ` by ${lc(fieldLabel(x))}`;
  // "4 products" already says the lines are products; only say "by product" when the split is something else.
  if (q.split && !(pf && q.split === "product" && pf.values.length > 1)) t += `${x && x !== "day" ? "," : ""} by ${lc(fieldLabel(q.split))}`;
  if (q.combined) t += q.split === "product" && pf ? ", each and together" : " (with combined)";
  return t;
}

/** Every number used anywhere in a report (for the alerts list). */
export const blockMetrics = (blocks: Block[]) => [...new Set(blocks.flatMap((b) => b.spec?.q.metrics ?? []))];
