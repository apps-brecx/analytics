// Costs, kept fresh: Inventory Hub has no way to push a change to us, so this
// asks it every few minutes, and re-costs only the orders a change touches.
import { prisma } from "../db";
import { applyCosts } from "../costs";
import { hubCreds } from "../connect/creds";
import { labelGap, labelsStopped, syncShippingCostsRecent, syncUnitCostsFast } from "../integrations/inventoryHub";
import { attributeOrders } from "../jobs/attribution";
import { todayKey } from "../tz";
import { costBook, dropCostBook } from "./order";

const SOURCE = "inventory-hub";
/** A change that reaches further back than this many orders is left to the hourly full re-cost. */
const MAX_RECOST = 3000;

export async function liveCosts() {
  const { url, apiKey } = await hubCreds();
  if (!url || !apiKey) return { skipped: "Inventory Hub is not connected" };
  // The first load (24 months of history) belongs to the hourly job; don't run beside it.
  if (!(await prisma.setting.findUnique({ where: { key: "costs_history_loaded" } }))) return { skipped: "first cost load still running" };
  const t0 = Date.now();
  try {
    const u = await syncUnitCostsFast();
    let recosted = 0;
    const touched = new Set<string>();
    if (u.changed.length) {
      dropCostBook();
      // A new cost row starts today, so it changes today's orders; a SKU's first cost ever reaches back over all of them.
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT o.id FROM "Order" o WHERE EXISTS (
          SELECT 1 FROM "OrderLine" l WHERE l."orderId" = o.id AND (
            (lower(l.sku) = ANY(${u.changed}::text[]) AND o."processedAt" >= ${new Date(todayKey())})
            OR lower(l.sku) = ANY(${u.firstCost}::text[])))
        ORDER BY o."processedAt" DESC LIMIT ${MAX_RECOST}`;
      const ids = rows.map((r) => r.id);
      for (let i = 0; i < ids.length; i += 500) recosted += await applyCosts({ id: { in: ids.slice(i, i + 500) } }, { book: await costBook() });
      ids.forEach((id) => touched.add(id));
    }
    const labels = await syncShippingCostsRecent(3);
    labels.forEach((id) => touched.add(id));
    // Profit per channel follows the cost: re-credit the orders whose cost moved.
    const all = [...touched];
    for (let i = 0; i < all.length; i += 200) await attributeOrders(all.slice(i, i + 200));
    const out = { skus: u.skus, costsChanged: u.changed.length, ordersRecosted: recosted, labelCosts: labels.length, ms: Date.now() - t0 };
    // The hub answering is not enough: if shipped orders stop getting a label cost, say so at the top of every page.
    const gap = await labelGap(), stopped = labelsStopped(gap);
    const message = stopped ? `Shipping costs stopped coming in: ${gap.missing} of ${gap.shipped} shipped orders from the last 4 days have none, so their profit reads too high` : null;
    await prisma.syncStatus.upsert({ where: { source: SOURCE }, create: { source: SOURCE, ranAt: new Date(), ok: !stopped, rows: u.skus, message }, update: { ranAt: new Date(), ok: !stopped, rows: u.skus, message } });
    return { ...out, labelsMissing: gap.missing };
  } catch (e) {
    await prisma.syncStatus.upsert({ where: { source: SOURCE }, create: { source: SOURCE, ok: false, message: String((e as Error).message).slice(0, 300) }, update: { ok: false, message: String((e as Error).message).slice(0, 300) } }).catch(() => {});
    throw e;
  }
}
