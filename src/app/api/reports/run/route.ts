// Works out one chart's numbers: POST { spec (builder chart), range, compare?, channels }.
import { ChartSpec, toEngine } from "@/lib/reports/blocks";
import { ReportError, runReport } from "@/lib/reports/engine";
import { CtxZ, guard, json, realChannels } from "@/lib/reports/http";

export const dynamic = "force-dynamic";
const Body = CtxZ.extend({ spec: ChartSpec });

export async function POST(req: Request) {
  const no = await guard(req);
  if (no) return no;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: "That chart couldn't be read." }, 400);
  if (!p.data.spec.q.metrics.length) return json({ error: "empty" }, 400);
  try {
    const r = await runReport(toEngine(p.data.spec), { range: p.data.range, compare: p.data.spec.compare ? p.data.compare : null, channels: await realChannels(p.data.channels) });
    return json(r);
  } catch (e) {
    if (e instanceof ReportError) return json({ error: e.problems.join(" ") }, 422);
    console.error("[reports] run failed", e);
    return json({ error: /timeout|canceling statement/i.test(String(e)) ? "This chart took too long. Try fewer days or a filter." : "This chart couldn't be worked out. Try again." }, 500);
  }
}
