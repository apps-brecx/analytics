"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireOwner } from "@/lib/connect/owner";
import { CARDS } from "@/lib/metrics";
import { LAYOUT_KEY, cleanLayout, personalLayoutKey } from "@/lib/home-layout";
import { ensureViewerId, viewerId } from "@/lib/viewer";

type Result = { ok: true } | { ok: false; error: string };

/**
 * Save a Summary layout. "me" keeps it for the current person only (today: this browser); "everyone" makes it the
 * default for anyone who hasn't arranged their own. Returns an error message instead of throwing so the editor can show it.
 */
export async function saveHomeLayout(raw: unknown, scope: "me" | "everyone" = "me"): Promise<Result> {
  await requireOwner();
  const layout = cleanLayout(raw, new Set(CARDS.map((c) => c.key)));
  if (!layout) return { ok: false, error: "That layout could not be read, so nothing was saved." };
  const me = await ensureViewerId();
  const key = scope === "everyone" ? LAYOUT_KEY : personalLayoutKey(me);
  await prisma.setting.upsert({ where: { key }, create: { key, value: layout }, update: { value: layout } });
  // Saving the default for everyone also puts this person back on it.
  if (scope === "everyone") await prisma.setting.deleteMany({ where: { key: personalLayoutKey(me) } });
  revalidatePath("/");
  return { ok: true };
}

/** Drop this person's own layout so they see the default again. */
export async function resetHomeLayout(): Promise<Result> {
  await requireOwner();
  const me = await viewerId();
  if (me) await prisma.setting.deleteMany({ where: { key: personalLayoutKey(me) } });
  revalidatePath("/");
  return { ok: true };
}
