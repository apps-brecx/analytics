// How fresh each data source is, for the strip at the top of every page.
import { prisma } from "../db";

export type Fresh = { key: string; label: string; at: Date | null; state: "live" | "ok" | "late" | "failed"; note: string };

const MIN = 60_000;
/** An hourly job that hasn't finished in this long has missed two runs. */
const HOURLY_LATE = 150 * MIN;

export async function freshness(now = Date.now()): Promise<Fresh[]> {
  const [rows, hooks, capture] = await Promise.all([
    prisma.syncStatus.findMany({ where: { source: { in: ["shopify-orders", "shopify-webhooks", "inventory-hub", "meta", "google", "tiktok", "klaviyo", "attribution", "attribution-live", "verify"] } } }),
    prisma.setting.findUnique({ where: { key: "shopify_webhooks" } }),
    prisma.setting.findUnique({ where: { key: "checkout_capture" } }),
  ]);
  const by = new Map(rows.map((r) => [r.source, r]));
  const out: Fresh[] = [];
  const latest = (...ds: (Date | null | undefined)[]) => ds.filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  const polled = (key: string, label: string, lateAfterMin: number, every: string) => {
    const r = by.get(key);
    if (!r?.ranAt) return;
    // A platform that was never connected only ever has a "not connected" failure; leave it out.
    if (!r.ok && /not connected/i.test(r.message ?? "")) return;
    const late = now - r.ranAt.getTime() > lateAfterMin * MIN;
    out.push({ key, label, at: r.ranAt, state: !r.ok ? "failed" : late ? "late" : "ok", note: !r.ok ? `Last try failed: ${r.message?.slice(0, 160) ?? "unknown error"}` : `Refreshes ${every}` });
  };

  // Orders: live when Shopify is subscribed to push them and the safety-net check is running.
  const poll = by.get("shopify-orders"), push = by.get("shopify-webhooks");
  const subscribed = ((hooks?.value as { missing?: string[] } | null)?.missing ?? ["?"]).length === 0;
  const checked = poll?.ranAt ?? null;
  if (checked || push?.ranAt) {
    const stale = !checked || now - checked.getTime() > 20 * MIN;
    out.push({
      key: "orders", label: "Orders", at: latest(checked, push?.ranAt),
      state: poll && !poll.ok ? "failed" : stale ? "late" : subscribed ? "live" : "ok",
      note: poll && !poll.ok ? `Last check failed: ${poll.message?.slice(0, 160) ?? "unknown error"}`
        : subscribed ? `Shopify sends each order, refund and edit as it happens${push?.ranAt ? "" : " (none has arrived yet)"}; a check every 2 minutes catches anything missed`
        : "Checked every 2 minutes; instant delivery from Shopify is not switched on yet",
    });
  }
  polled("inventory-hub", "Costs", 20, "every 5 minutes; each new order is costed as it lands");
  polled("meta", "Meta", 20, "every 5 minutes (Meta's own numbers trail by about 15 minutes)");
  polled("google", "Google", 35, "every 10 minutes");
  polled("tiktok", "TikTok", 20, "every 5 minutes");
  polled("klaviyo", "Klaviyo", 60, "every 15 minutes (Klaviyo's daily request limit)");
  // Each order is credited as it lands, and an hourly job refits the model and credits everything again. Either one
  // stopping is a problem: the hourly one once failed for 14 hours while new orders kept this looking fine.
  const refit = by.get("attribution")?.ranAt, perOrder = by.get("attribution-live")?.ranAt;
  const attr = latest(perOrder, refit);
  if (attr) {
    const behind = !!refit && now - refit.getTime() > HOURLY_LATE;
    out.push({ key: "attribution", label: "Attribution", at: behind ? refit : attr, state: behind || now - attr.getTime() > HOURLY_LATE ? "late" : perOrder ? "live" : "ok", note: behind ? "New orders are credited as they land, but the hourly refit has not finished" : "Each order is attributed as it lands; the model is refitted every hour" });
  }
  const checks = by.get("verify");
  if (checks?.ranAt && now - checks.ranAt.getTime() > HOURLY_LATE) out.push({ key: "verify", label: "Accuracy checks", at: checks.ranAt, state: "late", note: "The hourly comparison with Shopify, Meta and Google has not finished" });
  // What shoppers type at checkout stopped reaching us (verify.ts, hourly).
  const lost = (capture?.value as { lost?: string[] } | null)?.lost ?? [];
  if (lost.length) out.push({ key: "checkout", label: "Checkout details", at: checks?.ranAt ?? null, state: "failed", note: lost.join(". ") });
  return out;
}
