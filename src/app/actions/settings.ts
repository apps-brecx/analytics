"use server";
import { requireEditor } from "@/lib/connect/owner";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { CARDS } from "@/lib/metrics";

async function put(key: string, value: unknown) {
  await prisma.setting.upsert({ where: { key }, create: { key, value: value as object }, update: { value: value as object } });
}

export async function saveTargets(fd: FormData) {
  await requireEditor();
  const out: Record<string, number> = {};
  for (const c of CARDS) { const v = fd.get(`t_${c.key}`); if (v !== null && String(v).trim() !== "" && Number.isFinite(Number(v))) out[c.key] = Number(v); }
  await put("targets", out);
  revalidatePath("/", "layout");
}

export async function saveIncrementality(fd: FormData) {
  await requireEditor();
  const out: Record<string, number> = {};
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith("i_")) continue;
    const x = Number(v);
    if (String(v).trim() !== "" && Number.isFinite(x) && x >= 0 && x <= 2) out[k.slice(2)] = x;
  }
  await put("incrementality_factors", out);
  revalidatePath("/settings");
}

export async function saveSurvey(fd: FormData) {
  await requireEditor();
  const q = String(fd.get("question") ?? "").trim().slice(0, 120);
  if (q) await put("survey_question", q);
  revalidatePath("/settings");
}
