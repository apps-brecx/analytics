// What every Reports page hands the browser: the top bar's dates/comparison/channels, saved product lists, and whether AI is on.
import { aiEnabled } from "@/lib/ai";
import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { viewerId } from "@/lib/viewer";
import type { Ctx } from "@/components/reports/data";
import type { ProductList } from "@/components/reports/ctx";

type SP = Record<string, string | string[] | undefined>;

export async function reportsCtx(sp: SP): Promise<{ ctx: Ctx; productLists: ProductList[]; canAi: boolean }> {
  const f = await getFilters(sp);
  const viewer = await viewerId();
  const [lists, canAi] = await Promise.all([
    prisma.savedList.findMany({ where: { kind: "product", OR: [...(viewer ? [{ ownerId: viewer }] : []), { shared: true }] }, include: { items: { select: { refId: true }, take: 200 } }, orderBy: { updatedAt: "desc" }, take: 30 }),
    aiEnabled(),
  ]);
  const ids = [...new Set(lists.flatMap((l) => l.items.map((i) => i.refId)))];
  const titles = new Map((ids.length ? await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, title: true } }) : []).map((p) => [p.id, p.title]));
  const productLists = lists.map((l) => {
    const items = l.items.filter((i) => titles.has(i.refId));
    return { id: l.id, name: l.name, values: items.map((i) => i.refId), labels: items.map((i) => titles.get(i.refId) ?? i.refId) };
  }).filter((l) => l.values.length);
  const ctx: Ctx = { range: f.range, compare: f.compare === "none" ? null : f.compareRange, compareMode: f.compare, preset: f.preset, channels: f.channels, today: f.today };
  return { ctx, productLists, canAi };
}
