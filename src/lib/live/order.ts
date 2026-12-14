// What happens to one order the moment it lands or changes: store it, refresh
// its customer, cost it, and attribute it. Used by the webhook and the reconcile.
import { prisma } from "../db";
import { CostBook, applyCosts } from "../costs";
import { rebuildCustomer, syncOrderById } from "../integrations/shopify";
import { attributeOrders } from "../jobs/attribution";
import { indexCustomers, indexOrders } from "../search-index";
import { live } from "./state";

/** Unit costs are read once a minute, not once per order. */
export async function costBook(): Promise<CostBook> {
  if (live.book && Date.now() - live.book.at < 60_000) return live.book.book;
  const book = await CostBook.load();
  live.book = { book, at: Date.now() };
  return book;
}
export function dropCostBook() { live.book = null; }

/** After an order is stored: link the pixel visitor, refresh the customer, cost it, attribute it. */
export async function finishOrder(id: string) {
  const o = await prisma.order.findUnique({ where: { id }, select: { customerId: true, visitorId: true, processedAt: true } });
  if (!o) return false;
  if (!o.visitorId) {
    // The pixel's purchase event can arrive before the order does; pick up its visitor.
    const s = await prisma.webSession.findFirst({ where: { orderId: id, startedAt: { gte: new Date(o.processedAt.getTime() - 2 * 86_400_000) } }, select: { visitorId: true } });
    if (s) await prisma.order.update({ where: { id }, data: { visitorId: s.visitorId } });
  }
  if (o.customerId) await rebuildCustomer(o.customerId);
  await applyCosts({ id }, { book: await costBook() });
  await attributeOrders([id]);
  await indexOrders([id]).catch((e) => console.error("[search] index order", id, (e as Error).message));
  if (o.customerId) await indexCustomers([o.customerId]).catch((e) => console.error("[search] index customer", o.customerId, (e as Error).message));
  return true;
}

/** Read the order from Shopify and run it through everything. */
export async function processOrder(id: string) {
  const m = await syncOrderById(id);
  if (!m) return false;
  return finishOrder(id);
}

/** Shopify deleted the order: remove it (lines, refunds and credits go with it). */
export async function removeOrder(id: string) {
  const o = await prisma.order.findUnique({ where: { id }, select: { customerId: true } });
  if (!o) return false;
  await prisma.order.delete({ where: { id } });
  await prisma.searchDoc.deleteMany({ where: { kind: "order", key: id } });
  if (o.customerId) await rebuildCustomer(o.customerId);
  return true;
}
