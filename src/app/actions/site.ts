"use server";
import { revalidatePath } from "next/cache";
import { requireEditor } from "@/lib/connect/owner";
import { headers } from "next/headers";
import { pruneReplays, saveReplayConfig } from "@/lib/site/replay";
import { addInternalIp, clientIp, removeInternalIp } from "@/lib/internal-traffic";
import { currentUser } from "@/lib/users";

/** Turn visitor recording on or off, or change how long recordings are kept. Owner's browser only. */
export async function setRecording(form: FormData) {
  await requireEditor();
  const patch: { enabled?: boolean; retentionDays?: number } = {};
  const enabled = form.get("enabled");
  if (enabled === "1" || enabled === "0") patch.enabled = enabled === "1";
  const days = Number(form.get("days"));
  if ([3, 7, 14, 30].includes(days)) patch.retentionDays = days;
  await saveReplayConfig(patch);
  if (patch.retentionDays) await pruneReplays();
  revalidatePath("/site/sessions");
}

/** Add the internet address this browser is on now (or a typed one) to the team's addresses. */
export async function addTeamAddress(form: FormData) {
  await requireEditor();
  const typed = String(form.get("ip") ?? "").trim();
  const ip = typed || clientIp(headers());
  if (!ip) throw new Error("Couldn't tell which internet address you're on.");
  await addInternalIp(ip, String(form.get("label") ?? ""), (await currentUser())?.name ?? null);
  revalidatePath("/site/sessions");
}

export async function removeTeamAddress(form: FormData) {
  await requireEditor();
  await removeInternalIp(String(form.get("ip") ?? ""));
  revalidatePath("/site/sessions");
}
