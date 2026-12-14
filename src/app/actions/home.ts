"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireOwner } from "@/lib/connect/owner";
import { CARDS } from "@/lib/metrics";
import { LAYOUT_KEY, cleanLayout } from "@/lib/home-layout";

/** Save the Summary page layout everyone sees. Returns an error message instead of throwing so the editor can show it. */
export async function saveHomeLayout(raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireOwner();
  const layout = cleanLayout(raw, new Set(CARDS.map((c) => c.key)));
  if (!layout) return { ok: false, error: "That layout could not be read, so nothing was saved." };
  await prisma.setting.upsert({ where: { key: LAYOUT_KEY }, create: { key: LAYOUT_KEY, value: layout }, update: { value: layout } });
  revalidatePath("/");
  return { ok: true };
}

/** Go back to the standard Summary page. */
export async function resetHomeLayout(): Promise<{ ok: true }> {
  await requireOwner();
  await prisma.setting.deleteMany({ where: { key: LAYOUT_KEY } });
  revalidatePath("/");
  return { ok: true };
}
