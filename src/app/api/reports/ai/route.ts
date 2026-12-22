// The report builder's AI: POST { text, current?, where, range, channels } -> what to set up (checked against the
// catalog). Uses the store's Claude account and counts toward the same daily allowance as Ask AI.
import { z } from "zod";
import { aiEnabled } from "@/lib/ai";
import { addUsage, DAILY_LIMIT, usageToday } from "@/lib/chat/usage";
import { ChartSpec } from "@/lib/reports/blocks";
import { interpret, rangeFor } from "@/lib/reports/ai";
import { CtxZ, guard, json, realChannels } from "@/lib/reports/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
const Body = CtxZ.extend({ text: z.string().min(1).max(1000), current: ChartSpec.nullish(), where: z.enum(["builder", "report", "reports"]) });

export async function POST(req: Request) {
  const no = await guard(req);
  if (no) return no;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: "Bad request." }, 400);
  if (!(await aiEnabled())) return json({ error: "The AI needs a Claude API key first: add it in the Ask AI panel or on Connections." }, 409);
  const used = await usageToday();
  if (used.questions >= DAILY_LIMIT) return json({ error: `Today's limit of ${DAILY_LIMIT} AI requests is used up. It resets at midnight.` }, 429);
  await addUsage({ questions: 1 });
  try {
    const r = await interpret({ text: p.data.text, current: p.data.current ?? null, where: p.data.where, range: p.data.range, channels: await realChannels(p.data.channels) });
    addUsage({ usage: { input: r.usage.input, output: r.usage.output, cacheRead: 0, cacheWrite: 0 } }).catch(() => {});
    console.log(`[reports-ai] ${JSON.stringify({ where: p.data.where, action: r.out.action, ok: !r.problems.length, usage: r.usage })}`);
    return json({ action: r.out.action, template: r.out.template, spec: r.spec, every: r.out.every_chart, dates: rangeFor(r.out.dates), compare: r.out.compare_with, steps: r.out.steps.slice(0, 6), ask: r.out.ask.slice(0, 4), problems: r.problems });
  } catch (e) {
    console.error("[reports-ai] failed", e);
    return json({ error: (e as Error).message?.includes("couldn't") ? (e as Error).message : "The AI couldn't set that up just now. Try again, or drag the pieces in yourself." }, 502);
  }
}
