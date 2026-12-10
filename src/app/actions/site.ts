"use server";
import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/connect/owner";
import { pruneReplays, saveReplayConfig } from "@/lib/site/replay";

/** Turn visitor recording on or off, or change how long recordings are kept. Owner's browser only. */
export async function setRecording(form: FormData) {
  await requireOwner();
  const patch: { enabled?: boolean; retentionDays?: number } = {};
  const enabled = form.get("enabled");
  if (enabled === "1" || enabled === "0") patch.enabled = enabled === "1";
  const days = Number(form.get("days"));
  if ([3, 7, 14, 30].includes(days)) patch.retentionDays = days;
  await saveReplayConfig(patch);
  if (patch.retentionDays) await pruneReplays();
  revalidatePath("/site/sessions");
}
