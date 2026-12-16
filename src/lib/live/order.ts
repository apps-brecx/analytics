// What happens to one order the moment it lands or changes: store it, refresh
// its customer, cost it, and attribute it. Used by the webhook and the reconcile.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { CostBook, applyCosts } from "../costs";
import { rebuildCustomer, syncOrderById } from "../integrations/shopify";
import { attributeOrders } from "../jobs/attribution";
import { indexCustomers, indexOrders } from "../search-index";
import { live } from "./state";
import { latestVisitorBefore, linkVisitor, type Key } from "../identity";
import { trackingConfig } from "../tracking-config";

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
  const o = await prisma.order.findUnique({ where: { id }, select: { customerId: true, visitorId: true, processedAt: true, emailHash: true, channelKey: true } });
  if (!o) return false;
  let visitorId = o.visitorId;
  if (!visitorId) {
    // The pixel's purchase event can arrive before the order does; pick up its visitor.
    const s = await prisma.webSession.findFirst({ where: { orderId: id, startedAt: { gte: new Date(o.processedAt.getTime() - 2 * 86_400_000) } }, select: { visitorId: true } });
    if (s) { visitorId = s.visitorId; await prisma.order.update({ where: { id }, data: { visitorId } }); }
  }
  if (!visitorId) {
    // Or straight from the purchase event itself (a visit can hold more than one order).
    const day = 86_400_000;
    const [e] = await checkoutVisitors(new Date(o.processedAt.getTime() - day), new Date(o.processedAt.getTime() + day), id);
    if (e) { visitorId = e.visitorId; await prisma.order.updateMany({ where: { id, visitorId: null }, data: { visitorId } }); }
  }
  await linkOrder(id, { ...o, visitorId }).catch((e) => console.error("[identity] order", id, (e as Error).message));
  if (o.customerId) await rebuildCustomer(o.customerId);
  await applyCosts({ id }, { book: await costBook() });
  await attributeOrders([id]);
  await indexOrders([id]).catch((e) => console.error("[search] index order", id, (e as Error).message));
  if (o.customerId) await indexCustomers([o.customerId]).catch((e) => console.error("[search] index customer", o.customerId, (e as Error).message));
  return true;
}

/**
 * Orders our checkout pixel saw being bought (its purchase event names the order), still
 * without a visitor. Our own data only, no Shopify signal. `id` narrows it to one order.
 */
async function checkoutVisitors(since: Date, until: Date, id?: string) {
  return prisma.$queryRaw<{ id: string; visitorId: string }[]>`
    SELECT DISTINCT ON (o.id) o.id, e."visitorId"
    FROM "Event" e JOIN "Order" o ON o.id = e.props->>'orderId'
    WHERE e.type = 'checkout_completed' AND e.ts >= ${since} AND e.ts < ${until}
      AND o."visitorId" IS NULL AND NOT o.test ${id ? Prisma.sql`AND o.id = ${id}` : Prisma.empty}
    ORDER BY o.id, e.ts`;
}

/**
 * Safety net, every few minutes: ties each order to the visitor whose purchase our checkout
 * pixel saw, when the live link missed it (the event and the order arrive in either order,
 * and before 2026-12-16 a second batch of the same visit could wipe the purchase off it).
 */
export async function linkCheckoutOrders(days = 14) {
  const rows = await checkoutVisitors(new Date(Date.now() - days * 86_400_000), new Date(Date.now() + 3_600_000));
  const linked: string[] = [];
  for (const r of rows) {
    const u = await prisma.order.updateMany({ where: { id: r.id, visitorId: null }, data: { visitorId: r.visitorId } });
    if (u.count) linked.push(r.id);
  }
  for (let i = 0; i < linked.length; i += 200) await attributeOrders(linked.slice(i, i + 200));
  return { linked: linked.length };
}

/**
 * Marks the visit that placed each website order as "bought", so Website overview, the funnel and the Visitors
 * page count every website order our tracking saw. Two cases the live write missed:
 * 1. our checkout pixel reported the purchase inside a visit, but the visit wasn't marked (before 2026-12-16 a
 *    second batch of the same visit could wipe it);
 * 2. the order carries our visitor id (cart attribute) but the checkout pixel's purchase never arrived
 *    (express / Shop Pay checkouts): the visitor's latest visit before the order, within 3 days, placed it.
 * Each order marks at most one visit, and a visit already holding another order is left alone.
 */
export async function linkOrderVisits(days = 14) {
  const since = new Date(Date.now() - days * 86_400_000);
  const fromEvents = await prisma.$executeRaw`
    UPDATE "WebSession" s SET "orderId" = x.oid, revenue = COALESCE(s.revenue, x.total), "maxStep" = GREATEST(s."maxStep", 10)
      FROM (SELECT DISTINCT ON (o.id) e."sessionId", o.id oid, o."totalSales" total
              FROM "Event" e JOIN "Order" o ON o.id = regexp_replace(e.props->>'orderId', '\D', '', 'g')
             WHERE e.type = 'checkout_completed' AND e.ts >= ${since} AND NOT o.test
               AND NOT EXISTS (SELECT 1 FROM "WebSession" w WHERE w."orderId" = o.id)
             ORDER BY o.id, e.ts) x
     WHERE s.id = x."sessionId" AND s."orderId" IS NULL`;
  const fromVisitor = await prisma.$executeRaw`
    UPDATE "WebSession" s SET "orderId" = x.oid, revenue = COALESCE(s.revenue, x.total), "maxStep" = GREATEST(s."maxStep", 10)
      FROM (SELECT DISTINCT ON (v.sid) v.sid, v.oid, v.total FROM (
              SELECT o.id oid, o."totalSales" total, o."processedAt",
                     (SELECT w.id FROM "WebSession" w WHERE w."visitorId" = o."visitorId" AND w."startedAt" <= o."processedAt"
                         AND w."startedAt" >= o."processedAt" - interval '3 days' AND w."orderId" IS NULL ORDER BY w."startedAt" DESC LIMIT 1) sid
                FROM "Order" o
               WHERE o."channelKey" = 'online_store' AND NOT o.test AND o."totalSales" > 0 AND o."visitorId" IS NOT NULL AND o."processedAt" >= ${since}
                 AND NOT EXISTS (SELECT 1 FROM "WebSession" w WHERE w."orderId" = o.id)) v
             WHERE v.sid IS NOT NULL ORDER BY v.sid, v."processedAt") x
     WHERE s.id = x.sid AND s."orderId" IS NULL`;
  return { fromEvents, fromVisitor };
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

/**
 * Server-side identity for an order, straight from Shopify (no browser needed): the order's
 * email and customer join the visitor that placed it. An online-store order the pixel never
 * tied to a browser (blocked script, cart attribute lost) gets the shopper's most recent
 * visitor before the order, found by email, marked visitorVia = "email_match".
 */
export async function linkOrder(id: string, o: { visitorId: string | null; emailHash: string | null; customerId: string | null; processedAt: Date; channelKey: string }) {
  if (!(await trackingConfig()).shopifyOrders) return; // "Shopify orders" switch on the Tracking page
  const keys: Key[] = [];
  if (o.emailHash) keys.push({ kind: "email", value: o.emailHash });
  if (o.customerId) keys.push({ kind: "customer", value: o.customerId });
  if (!keys.length) return;
  if (o.visitorId) { await linkVisitor(o.visitorId, keys); return; }
  if (o.channelKey !== "online_store") return;
  const v = await latestVisitorBefore(keys, o.processedAt);
  if (v) await prisma.order.updateMany({ where: { id, visitorId: null }, data: { visitorId: v, visitorVia: "email_match" } });
}

/**
 * One-time catch-up after identity links were added: run every online-store order since the
 * pixel started through linkOrder, newest first, in batches, until done.
 */
export async function backfillOrderLinks(budgetMs = 4 * 60_000) {
  if (!(await trackingConfig()).shopifyOrders) return { skipped: "Shopify orders switch is off" };
  const st = await prisma.setting.findUnique({ where: { key: "identity_orders_backfill" } });
  const state = (st?.value as { done?: boolean; before?: string } | null) ?? {};
  if (state.done) return { skipped: "done" };
  const stop = Date.now() + budgetMs;
  let before = state.before ? new Date(state.before) : new Date();
  let n = 0;
  while (Date.now() < stop) {
    const orders = await prisma.order.findMany({
      where: { processedAt: { lt: before, gte: new Date("2026-12-09T00:00:00Z") }, test: false, OR: [{ emailHash: { not: null } }, { customerId: { not: null } }] },
      select: { id: true, visitorId: true, emailHash: true, customerId: true, processedAt: true, channelKey: true }, orderBy: { processedAt: "desc" }, take: 100,
    });
    if (!orders.length) { state.done = true; break; }
    for (const o of orders) { await linkOrder(o.id, o).catch(() => {}); n++; }
    before = orders[orders.length - 1].processedAt;
    state.before = before.toISOString();
  }
  await prisma.setting.upsert({ where: { key: "identity_orders_backfill" }, create: { key: "identity_orders_backfill", value: state }, update: { value: state } });
  // Orders that just got a visitor need their credit worked out again.
  if (n) { const changed = await prisma.order.findMany({ where: { visitorVia: "email_match" }, select: { id: true } }); for (let i = 0; i < changed.length; i += 200) await attributeOrders(changed.slice(i, i + 200).map((o) => o.id)); }
  return { orders: n, done: Boolean(state.done) };
}
