"use server";
import { revalidatePath } from "next/cache";
import { requireEditor } from "@/lib/connect/owner";
import { KLAVIYO_FIELDS, saveTrackingConfig, trackingConfig, type KlaviyoField } from "@/lib/tracking-config";
import { ensureWebhooks } from "@/lib/live/webhooks";

/** Save the switches on the Tracking page. Owner's browser only. */
export async function saveTracking(form: FormData) {
  await requireEditor();
  const before = await trackingConfig();
  const on = (k: string) => form.get(k) === "on";
  const cfg = await saveTrackingConfig({
    signalMatch: on("signalMatch"),
    shopifyBrowserId: on("shopifyBrowserId"), shopifyCheckouts: on("shopifyCheckouts"), shopifyOrders: on("shopifyOrders"),
    klaviyo: {
      sendVisits: on("sendVisits"), recognizeClicks: on("recognizeClicks"),
      fields: KLAVIYO_FIELDS.map((f) => f.key).filter((k) => on(`f_${k}`)) as KlaviyoField[],
      backfillDays: Number(form.get("backfillDays")),
    },
  });
  // Turn Shopify's checkout messages on or off right away, not at the next 6-hourly check.
  if (cfg.shopifyCheckouts !== before.shopifyCheckouts) await ensureWebhooks().catch((e) => console.error("[tracking] webhooks", (e as Error).message));
  revalidatePath("/tracking");
}
