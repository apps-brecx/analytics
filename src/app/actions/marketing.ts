"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireEditor } from "@/lib/connect/owner";

/** Give a partner id (Impact only puts a number in its links) a name that every page then shows. Empty name = forget it. */
export async function nameSource(key: string, name: string) {
  await requireEditor();
  if (!/^impact:\d{1,12}$/.test(key)) throw new Error("Only Impact partner numbers can be named.");
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 80);
  const cur = ((await prisma.setting.findUnique({ where: { key: "source_names" } }))?.value ?? {}) as Record<string, string>;
  const next = { ...cur };
  if (clean) next[key] = clean; else delete next[key];
  await prisma.setting.upsert({ where: { key: "source_names" }, create: { key: "source_names", value: next }, update: { value: next } });
  revalidatePath("/marketing", "layout");
}
