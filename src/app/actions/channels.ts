"use server";
import { requireEditor } from "@/lib/connect/owner";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";

/** Save which sales channels count everywhere in the dashboard. */
export async function saveIncludedChannels(keys: string[]) {
  await requireEditor();
  const all = await prisma.salesChannel.findMany({ select: { key: true } });
  for (const c of all) await prisma.salesChannel.update({ where: { key: c.key }, data: { included: keys.includes(c.key) } });
  revalidatePath("/", "layout");
}

export async function saveChannelSet(name: string, keys: string[]) {
  await requireEditor();
  const n = name.trim().slice(0, 60);
  if (!n) return;
  await prisma.channelSet.upsert({ where: { name: n }, create: { name: n, keys }, update: { keys } });
  revalidatePath("/", "layout");
}

export async function deleteChannelSet(id: string) {
  await requireEditor();
  await prisma.channelSet.delete({ where: { id } }).catch(() => {});
  revalidatePath("/", "layout");
}
