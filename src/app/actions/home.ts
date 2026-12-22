"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireEditor, requireOwner } from "@/lib/connect/owner";
import { CARDS } from "@/lib/metrics";
import { SHARED_ONLY, LAYOUT_KEY, MAX_LINES, chartLinesKey, cleanLayout, isDaily, personalLayoutKey } from "@/lib/home-layout";
import { ensureViewerId, viewerId } from "@/lib/viewer";

type Result = { ok: true } | { ok: false; error: string };

/**
 * Save a Summary layout. "me" keeps it for the current person only (today: this browser); "everyone" makes it the
 * default for anyone who hasn't arranged their own. Returns an error message instead of throwing so the editor can show it.
 */
export async function saveHomeLayout(raw: unknown, scope: "me" | "everyone" = "me"): Promise<Result> {
  await requireOwner();
  if (scope === "everyone") await requireEditor();
  const layout = cleanLayout(raw, new Set(CARDS.map((c) => c.key)));
  if (!layout) return { ok: false, error: "That layout could not be read, so nothing was saved." };
  const me = await ensureViewerId();
  const save = (key: string, value: typeof layout) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  // Saved cards are private, so they stay out of everyone's default; this person keeps their own layout with them.
  const forAll = { ...layout, blocks: layout.blocks.filter(SHARED_ONLY) };
  const keepsOwn = scope === "me" || forAll.blocks.length < layout.blocks.length;
  if (scope === "everyone") await save(LAYOUT_KEY, forAll);
  if (keepsOwn) await save(personalLayoutKey(me), layout);
  // The saved layout already holds the lines ticked on its charts (the editor starts from them), so forget the separate choice.
  await prisma.setting.deleteMany({ where: { key: chartLinesKey(me) } });
  // Saving the default for everyone also puts this person back on it.
  if (!keepsOwn) await prisma.setting.deleteMany({ where: { key: personalLayoutKey(me) } });
  revalidatePath("/");
  return { ok: true };
}

/** Drop this person's own layout so they see the default again. */
export async function resetHomeLayout(): Promise<Result> {
  await requireOwner();
  const me = await viewerId();
  if (me) await prisma.setting.deleteMany({ where: { key: { in: [personalLayoutKey(me), chartLinesKey(me)] } } });
  revalidatePath("/");
  return { ok: true };
}

/**
 * Remember which lines this person ticked on a Home chart (the "Lines" button), without touching their layout.
 * `metrics` null forgets the choice, so the chart shows the lines its layout gives it again.
 * No page refresh: the chart has already redrawn in the browser.
 */
export async function saveChartLines(blockId: string, metrics: string[] | null): Promise<Result> {
  await requireOwner();
  if (!/^[a-z0-9_-]{1,40}$/i.test(blockId)) return { ok: false, error: "Unknown chart." };
  // One unit per chart: lines that don't share the first line's unit are dropped.
  const fmtOf = new Map(CARDS.map((c) => [c.key, c.fmt]));
  const valid = metrics ? [...new Set(metrics)].filter((k) => fmtOf.has(k) && isDaily(k)) : null;
  const keep = valid ? valid.filter((k) => fmtOf.get(k) === fmtOf.get(valid[0])).slice(0, MAX_LINES) : null;
  if (metrics && !keep?.length) return { ok: false, error: "Pick at least one line." };
  const me = await ensureViewerId();
  const key = chartLinesKey(me);
  const row = await prisma.setting.findUnique({ where: { key } });
  const all = { ...((row?.value ?? {}) as Record<string, string[]>) };
  if (keep) all[blockId] = keep; else delete all[blockId];
  await prisma.setting.upsert({ where: { key }, create: { key, value: all }, update: { value: all } });
  return { ok: true };
}
