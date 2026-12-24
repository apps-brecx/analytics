"use server";
import { revalidatePath } from "next/cache";
import { requireEditor } from "@/lib/connect/owner";
import { prisma } from "@/lib/db";

/** Disconnect an AI app. Its keys stop working at once. */
export async function disconnectAiApp(form: FormData) {
  await requireEditor();
  await prisma.aiApp.deleteMany({ where: { id: String(form.get("id") ?? "") } });
  revalidatePath("/connections");
}
