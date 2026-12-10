// Orders waiting to be processed after a webhook. Shopify sends several
// webhooks for one order within a second or two (created, updated, paid,
// transaction), so each order waits briefly and is processed once.
import { prisma } from "../db";
import { processOrder, removeOrder } from "./order";
import { live } from "./state";

const SOURCE = "shopify-webhooks";

export function enqueueOrder(id: string, topic: string, delayMs = 1500) {
  const cur = live.pending.get(id);
  if (cur) clearTimeout(cur.timer);
  // A delete wins over anything else queued for the same order.
  const t = cur?.topic === "orders/delete" ? cur.topic : topic;
  const timer = setTimeout(() => {
    live.pending.delete(id);
    live.chain = live.chain.then(() => handle(id, t)).catch(() => {});
  }, delayMs);
  live.pending.set(id, { timer, topic: t });
}

async function handle(id: string, topic: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      if (topic === "orders/delete") await removeOrder(id); else await processOrder(id);
      live.recent.set(id, Date.now());
      if (live.recent.size > 2000) for (const [k, at] of live.recent) if (Date.now() - at > 600_000) live.recent.delete(k);
      await prisma.syncStatus.upsert({ where: { source: SOURCE }, create: { source: SOURCE, ranAt: new Date(), ok: true, rows: 1 }, update: { ranAt: new Date(), ok: true, message: null, rows: { increment: 1 } } });
      return;
    } catch (e) {
      if (attempt < 2) { await new Promise((r) => setTimeout(r, 3000 * (attempt + 1))); continue; }
      // The reconcile picks the order up within minutes; record why the instant path failed.
      console.error("webhook order", id, topic, e);
      await prisma.syncStatus.upsert({ where: { source: SOURCE }, create: { source: SOURCE, ranAt: new Date(), ok: false, message: String((e as Error).message).slice(0, 300) }, update: { ok: false, message: String((e as Error).message).slice(0, 300) } }).catch(() => {});
      return;
    }
  }
}
