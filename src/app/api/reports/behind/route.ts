// The orders or visits behind one point of a chart: POST { spec, range, channels, x, split }.
import { z } from "zod";
import { ChartSpec, toEngine } from "@/lib/reports/blocks";
import { behind, ReportError } from "@/lib/reports/engine";
import { CtxZ, guard, json, realChannels } from "@/lib/reports/http";

export const dynamic = "force-dynamic";
const Body = CtxZ.extend({ spec: ChartSpec, x: z.string().max(300).nullable(), split: z.string().max(300).nullable() });

export async function POST(req: Request) {
  const no = await guard(req);
  if (no) return no;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: "Bad request." }, 400);
  try {
    return json(await behind(toEngine(p.data.spec), { range: p.data.range, channels: await realChannels(p.data.channels) }, { x: p.data.x, split: p.data.split }));
  } catch (e) {
    if (e instanceof ReportError) return json({ error: e.problems.join(" ") }, 422);
    console.error("[reports] behind failed", e);
    return json({ error: "Couldn't load the orders behind this." }, 500);
  }
}
