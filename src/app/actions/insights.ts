"use server";
import { requireEditor, requireOwner } from "@/lib/connect/owner";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { snapshot } from "@/lib/snapshot";
import { aiEnabled, askAnalyst } from "@/lib/ai";
import { runInsights } from "@/lib/jobs/insights";

export async function ask(form: FormData) {
  await requireOwner();
  const question = String(form.get("q") ?? "").trim().slice(0, 500);
  if (!question) return;
  const sp = JSON.parse(String(form.get("sp") ?? "{}")) as Record<string, string>;
  if (!(await aiEnabled())) {
    await prisma.insight.create({ data: { kind: "qa", title: question, body: "The AI analyst isn't switched on yet: use Ask a question at the top right and paste a Claude API key." } });
  } else {
    const f = await getFilters(sp);
    try {
      const answer = await askAnalyst(question, await snapshot(f));
      await prisma.insight.create({ data: { kind: "qa", title: question, body: answer, data: { range: f.range } } });
    } catch (e) {
      await prisma.insight.create({ data: { kind: "qa", title: question, body: `Could not get an answer: ${(e as Error).message}` } });
    }
  }
  revalidatePath("/insights");
}

export async function runNow() {
  await requireEditor();
  await runInsights({});
  revalidatePath("/insights");
}

export async function setAnomalyStatus(form: FormData) {
  await requireEditor();
  await prisma.anomaly.update({ where: { id: String(form.get("id")) }, data: { status: String(form.get("status")) === "resolved" ? "resolved" : "dismissed" } });
  revalidatePath("/insights");
}
