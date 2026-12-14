"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/connect/owner";
import { runAdSignals } from "@/lib/adsignals/run";
import { FEEDS, getConfig, saveConfig } from "@/lib/adsignals/config";
import { SEGMENTS } from "@/lib/adsignals/segments";

const back = (q: string) => redirect(`/ad-signals?${q}`);

/** Re-run the read-only checks and the audience counts now (and send whatever is switched on, like the hourly run). */
export async function checkAdSignals() {
  try { await requireOwner(); } catch (e) { back(`err=${encodeURIComponent((e as Error).message)}`); }
  await runAdSignals();
  revalidatePath("/ad-signals");
}

/** Save the switches and choices. Only the owner's browser can change them. */
export async function saveAdSignals(fd: FormData) {
  try { await requireOwner(); } catch (e) { back(`err=${encodeURIComponent((e as Error).message)}`); }
  const cur = await getConfig();
  const feeds = Object.fromEntries(FEEDS.map((f) => [f, fd.get(`feed_${f}`) === "on"])) as typeof cur.feeds;
  const accept = fd.get("google_terms") === "on";
  if (feeds.google_audiences && !cur.googleTermsAt && !accept) back(`err=${encodeURIComponent("To send audiences to Google, tick that you accept Google's Customer Match policy.")}`);
  await saveConfig({
    ...cur,
    feeds,
    segments: fd.getAll("segment").map(String).filter((k) => SEGMENTS.some((s) => s.key === k)),
    metaAccounts: fd.getAll("meta_account").map(String).filter((a) => /^\d+$/.test(a)),
    metaDataset: String(fd.get("meta_dataset") ?? "").replace(/\D/g, "") || cur.metaDataset,
    googleAction: String(fd.get("google_action") ?? "").replace(/\D/g, ""),
    googleTxid: fd.get("google_txid") === "name" ? "name" : "id",
    googleValue: fd.get("google_value") === "total" ? "total" : "subtotal",
    googleTermsAt: cur.googleTermsAt ?? (accept ? new Date().toISOString() : undefined),
  });
  revalidatePath("/ad-signals");
  back("saved=1");
}
