// Charts from custom reports that people put on Home: each one is read from its report (so edits to the report
// show on Home) and worked out with Home's dates, comparison and sales channels. A report that was deleted or is
// no longer shared with this person shows a short note instead.
import { prisma } from "../db";
import type { Block as HomeBlock } from "../home-layout";
import { toEngine, type ChartSpec } from "./blocks";
import { runReport, type Ctx, type Result } from "./engine";
import { blocksOf, roleOf, who } from "./store";

export type HomeReport = { title: string; href: string; spec: ChartSpec | null; result: Result | null; error: string | null };

export async function reportsOnHome(blocks: HomeBlock[], ctx: Ctx, keep: string): Promise<Record<string, HomeReport>> {
  const wanted = blocks.flatMap((b) => (b.type === "report" ? [b] : []));
  if (!wanted.length) return {};
  const { viewer, userId } = await who();
  const rows = await prisma.report.findMany({ where: { id: { in: [...new Set(wanted.map((b) => b.reportId))] } } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: Record<string, HomeReport> = {};
  await Promise.all(wanted.map(async (b) => {
    const r = byId.get(b.reportId);
    const href = `/reports/${b.reportId}${keep}`;
    if (!r || r.deletedAt || !roleOf(r, viewer, userId)) { out[b.id] = { title: "Report chart", href: "/reports", spec: null, result: null, error: "This report was deleted or isn't shared with you any more. Remove it with Customize." }; return; }
    const block = blocksOf(r.blocks).find((x) => x.id === b.blockId);
    if (!block?.spec) { out[b.id] = { title: r.name, href, spec: null, result: null, error: "This chart was taken off its report. Remove it with Customize." }; return; }
    const spec = block.spec;
    try {
      const result = await runReport(toEngine(spec), { range: ctx.range, compare: spec.compare ? ctx.compare : null, channels: ctx.channels });
      out[b.id] = { title: spec.title, href, spec, result, error: null };
    } catch (e) {
      out[b.id] = { title: spec.title, href, spec, result: null, error: (e as Error).message || "This chart couldn't load." };
    }
  }));
  return out;
}
