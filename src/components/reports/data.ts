"use client";
// Talking to the reports API from the browser: a chart's numbers (kept for a minute so moving between screens is
// instant), filter choices, the orders behind a point, and the AI.
import { useEffect, useRef, useState } from "react";
import type { ChartSpec } from "@/lib/reports/blocks";
import type { Behind, Result } from "@/lib/reports/engine";
import type { Range } from "@/lib/days";
import { toView, type View } from "@/lib/reports/view";

export type Ctx = { range: Range; compare: Range | null; compareMode: string; preset: string; channels: string[]; today: string };

const cache = new Map<string, { at: number; p: Promise<Result> }>();
async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Something went wrong. Try again.");
  return j as T;
}

export function runChart(spec: ChartSpec, ctx: Ctx): Promise<Result> {
  const body = { spec, range: ctx.range, compare: ctx.compare, channels: ctx.channels };
  const key = JSON.stringify(body);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.p;
  const p = post<Result>("/api/reports/run", body);
  cache.set(key, { at: Date.now(), p });
  p.catch(() => cache.delete(key));
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return p;
}

/** A chart's numbers for the page's dates; keeps showing the last ones while new ones load. */
export function useChart(spec: ChartSpec | undefined, ctx: Ctx, frozen?: Result | null) {
  const [state, setState] = useState<{ view: View | null; loading: boolean; error: string | null }>({ view: frozen ? toView(frozen) : null, loading: !frozen, error: null });
  const seq = useRef(0);
  const key = spec ? JSON.stringify([spec, ctx.range, ctx.compare, ctx.channels]) : "";
  useEffect(() => {
    if (frozen) return;
    if (!spec || !spec.q.metrics.length) { setState({ view: null, loading: false, error: null }); return; }
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    runChart(spec, ctx).then((r) => { if (n === seq.current) setState({ view: toView(r), loading: false, error: null }); },
      (e: Error) => { if (n === seq.current) setState((s) => ({ ...s, loading: false, error: e.message })); });
  }, [key, frozen]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

export async function loadValues(dim: string, q: string, ctx: Ctx): Promise<{ key: string; label: string }[]> {
  const u = new URLSearchParams({ dim, q, from: ctx.range.from, to: ctx.range.to, ch: ctx.channels.join(",") });
  const r = await fetch(`/api/reports/values?${u}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Couldn't load the choices.");
  return j.values;
}

export const loadBehind = (spec: ChartSpec, ctx: Ctx, x: string | null, split: string | null) =>
  post<Behind>("/api/reports/behind", { spec, range: ctx.range, compare: null, channels: ctx.channels, x, split });

export type AiReply = {
  action: "chart" | "template" | "every_chart" | "none"; template: string | null; spec: ChartSpec | null;
  every: { x: string | null; compare: boolean | null } | null; dates: { preset: string; from?: string; to?: string } | null;
  compare: "previous_period" | "previous_year" | "none" | null; steps: string[];
  ask: { question: string; dim: string; options: { key: string; label: string }[]; multi: boolean }[]; problems: string[];
};
export const askAi = (text: string, current: ChartSpec | null, where: "builder" | "report" | "reports", ctx: Ctx) =>
  post<AiReply>("/api/reports/ai", { text, current, where, range: ctx.range, compare: null, channels: ctx.channels });
