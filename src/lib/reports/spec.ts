// A report block's description: what to show, along what, split by what, filtered how. Saved as JSON (reports,
// Home blocks, share links, emails) and written by the builder or the AI; the engine is the only thing that reads it.
// The dates, comparison and sales channels come from the page (the top bar), not from here, so one report follows them.
import { z } from "zod";
import { DIM, GRAINS, METRIC, plan, type Grain } from "./catalog";

const dimKey = z.string().refine((k) => DIM.has(k), { message: "Unknown breakdown" });

export const ReportSpec = z.object({
  metrics: z.array(z.string().refine((k) => METRIC.has(k), { message: "Unknown number" })).min(1).max(8),
  /** Bottom axis: a time bucket or a breakdown. Leave out for one total per number. */
  across: z.union([
    z.object({ time: z.enum(GRAINS.map((g) => g.key) as [Grain, ...Grain[]]) }),
    z.object({ dim: dimKey }),
  ]).nullish(),
  /** One line/bar per value of this breakdown. */
  split: dimKey.nullish(),
  filters: z.array(z.object({ dim: dimKey, values: z.array(z.string().max(300)).min(1).max(200), exclude: z.boolean().optional() })).max(10).default([]),
  /** Biggest N split values; the rest are added up as "Others". */
  top: z.number().int().min(1).max(50).default(10),
  /** Also show the selected split values added together. */
  combined: z.boolean().default(false),
  /** Credit model for credited sales and ROAS. */
  credit: z.object({ model: z.string().max(40), window: z.number().int().min(1).max(90) }).default({ model: "house", window: 30 }),
});
export type ReportSpec = z.infer<typeof ReportSpec>;
export type ReportSpecInput = z.input<typeof ReportSpec>;

/** Every breakdown the spec uses (bottom axis, split, filters). */
export function specDims(s: ReportSpec): string[] {
  const out = new Set<string>();
  if (s.across && "dim" in s.across) out.add(s.across.dim);
  if (s.split) out.add(s.split);
  for (const f of s.filters) out.add(f.dim);
  return [...out];
}

/** Parse and check a spec against the catalog. Problems come back in plain words, one per line. */
export function checkSpec(input: unknown): { ok: true; spec: ReportSpec } | { ok: false; problems: string[] } {
  const r = ReportSpec.safeParse(input);
  if (!r.success) return { ok: false, problems: r.error.issues.map((i) => `${i.path.join(".") || "report"}: ${i.message}`) };
  const s = r.data;
  const problems: string[] = [];
  if (s.split && s.across && "dim" in s.across && s.across.dim === s.split) problems.push("The bottom axis and the split can't be the same breakdown.");
  const grain = s.across && "time" in s.across ? s.across.time : undefined;
  for (const m of s.metrics) {
    const p = plan(m, specDims(s), grain);
    if (!p.ok) problems.push(p.why);
  }
  return problems.length ? { ok: false, problems } : { ok: true, spec: s };
}
