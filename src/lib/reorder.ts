// Reorder timing: how long each product lasts before the same customer buys it again, and which
// customers are due to buy again soon. Built from orders on the selected sales channels.
//
// Definitions (shown on the page as well):
//  - A purchase is an order (not cancelled, not a test) with the product in it at a price above $0.
//  - Days to reorder = days from one purchase of the product to the same customer's next purchase of it.
//    Gaps under 2 days are left out (a second order placed right after the first is a top-up, not a reorder).
//  - Only customers who did reorder count towards the days, so the figure is "how long it lasted for people
//    who came back", not a promise that others will.
//  - Bought again within 180 days = of the customers whose first purchase of it is at least 180 days old,
//    the share who bought it again within 180 days of that first purchase.
//  - Due to reorder = the customer's last purchase of the product + the product's median days to reorder.
import { Prisma } from "@prisma/client";
import { cached, timedQuery } from "./timed";

const num = (v: unknown) => (v == null ? 0 : Number(v));
const MIN_GAPS = 20; // products need this many observed reorders before their timing is used

export type ReorderStat = {
  key: string; productId: string | null; title: string;
  buyers: number; purchases: number; gaps: number;
  p25: number | null; median: number | null; p75: number | null; perUnit: number | null; medianQty: number;
  oldBuyers: number; rebuy180: number; nextAny: number | null; reliable: boolean;
};

const live = (channels: string[]) => Prisma.sql`o."customerId" IS NOT NULL AND o."cancelledAt" IS NULL AND NOT o.test AND o."channelKey" IN (${Prisma.join(channels)})`;
const PK = Prisma.sql`COALESCE(l."productId", 't:' || l.title)`;

export function reorderStats(channels: string[]): Promise<ReorderStat[]> {
  return cached(`reorder:${[...channels].sort().join(",")}`, 15 * 60_000, async () => {
    if (!channels.length) return [];
    const rows = await timedQuery<Record<string, unknown>>(Prisma.sql`
      WITH ord AS (
        SELECT o.id, LEAD(o."processedAt") OVER (PARTITION BY o."customerId" ORDER BY o."processedAt", o.id) nxt_any
          FROM "Order" o WHERE ${live(channels)}
      ), p AS (
        SELECT o."customerId" cid, ${PK} pk, MAX(l."productId") pid, o.id oid, o."processedAt" ts, SUM(l.quantity)::int q, MAX(l.title) title
          FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
         WHERE ${live(channels)} AND l.price > 0
         GROUP BY 1, 2, 4, 5
      ), g AS (
        SELECT p.*, ord.nxt_any,
               LEAD(p.ts) OVER (PARTITION BY p.cid, p.pk ORDER BY p.ts, p.oid) nxt,
               ROW_NUMBER() OVER (PARTITION BY p.cid, p.pk ORDER BY p.ts, p.oid) k,
               MIN(p.ts) OVER (PARTITION BY p.cid, p.pk) first_ts
          FROM p JOIN ord ON ord.id = p.oid
      ), d AS (
        SELECT g.*, EXTRACT(EPOCH FROM (nxt - ts)) / 86400 gap, EXTRACT(EPOCH FROM (nxt_any - ts)) / 86400 gap_any FROM g
      )
      SELECT pk, MAX(pid) pid, MAX(title) title, COUNT(DISTINCT cid) buyers, COUNT(*) purchases,
             COUNT(*) FILTER (WHERE gap >= 2) gaps,
             percentile_cont(0.25) WITHIN GROUP (ORDER BY gap) FILTER (WHERE gap >= 2) p25,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY gap) FILTER (WHERE gap >= 2) median,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY gap) FILTER (WHERE gap >= 2) p75,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY gap / GREATEST(q, 1)) FILTER (WHERE gap >= 2) per_unit,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY q) median_qty,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY gap_any) FILTER (WHERE gap_any >= 2) next_any,
             COUNT(*) FILTER (WHERE k = 1 AND first_ts < now() - interval '180 days') old_buyers,
             COUNT(*) FILTER (WHERE k = 1 AND first_ts < now() - interval '180 days' AND gap >= 2 AND nxt < ts + interval '180 days') rebuy180
        FROM d GROUP BY pk HAVING COUNT(DISTINCT cid) >= 20`, 30_000);
    return rows.map((r) => {
      const gaps = num(r.gaps);
      return {
        key: String(r.pk), productId: (r.pid as string | null) ?? null, title: String(r.title),
        buyers: num(r.buyers), purchases: num(r.purchases), gaps,
        p25: r.p25 == null ? null : num(r.p25), median: r.median == null ? null : num(r.median), p75: r.p75 == null ? null : num(r.p75),
        perUnit: r.per_unit == null ? null : num(r.per_unit), medianQty: num(r.median_qty),
        oldBuyers: num(r.old_buyers), rebuy180: num(r.rebuy180), nextAny: r.next_any == null ? null : num(r.next_any),
        reliable: gaps >= MIN_GAPS,
      } satisfies ReorderStat;
    }).sort((a, b) => b.buyers - a.buyers);
  });
}

export type DueRow = {
  customerId: string; emailHash: string | null; productKey: string; productId: string | null; title: string;
  lastBought: Date; qty: number; dueAt: Date; typicalDays: number; lastOrderAny: Date; orderedSince: boolean; otherDue: number;
};

/**
 * Customers due to buy a product again: last purchase + that product's median days to reorder falls between
 * `overdueDays` ago and `aheadDays` from now. One row per customer (their soonest product); `otherDue` counts
 * the other products they are due for. Only products with at least 20 observed reorders are used.
 * This is what the Klaviyo reminders read.
 */
export async function dueToReorder(channels: string[], opts: { aheadDays?: number; overdueDays?: number; limit?: number } = {}): Promise<DueRow[]> {
  const ahead = opts.aheadDays ?? 14, overdue = opts.overdueDays ?? 30;
  const stats = (await reorderStats(channels)).filter((s) => s.reliable && s.median != null);
  if (!stats.length) return [];
  const rows = await timedQuery<Record<string, unknown>>(Prisma.sql`
    WITH m AS (SELECT * FROM unnest(${stats.map((s) => s.key)}::text[], ${stats.map((s) => s.median!)}::float8[]) AS m(pk, days)),
    last AS (
      SELECT DISTINCT ON (o."customerId", ${PK}) o."customerId" cid, ${PK} pk, l."productId" pid, l.title, o."processedAt" ts, l.quantity q
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
       WHERE ${live(channels)} AND l.price > 0 AND o."processedAt" > now() - interval '2 years'
       ORDER BY o."customerId", ${PK}, o."processedAt" DESC
    ), due AS (
      SELECT last.*, m.days, last.ts + m.days * interval '1 day' due_at FROM last JOIN m USING (pk)
       WHERE last.ts + m.days * interval '1 day' BETWEEN now() - make_interval(days => ${overdue}::int) AND now() + make_interval(days => ${ahead}::int)
    )
    SELECT due.*, c."emailHash", (SELECT MAX(o."processedAt") FROM "Order" o WHERE o."customerId" = due.cid AND o."cancelledAt" IS NULL AND NOT o.test) last_any
      FROM due LEFT JOIN "Customer" c ON c.id = due.cid
     ORDER BY due.due_at LIMIT 20000`, 30_000);
  const byCustomer = new Map<string, DueRow>();
  for (const r of rows) {
    const cid = String(r.cid);
    const prev = byCustomer.get(cid);
    if (prev) { prev.otherDue++; continue; } // rows come soonest first
    const lastBought = r.ts as Date, lastAny = r.last_any as Date;
    byCustomer.set(cid, {
      customerId: cid, emailHash: (r.emailHash as string | null) ?? null, productKey: String(r.pk), productId: (r.pid as string | null) ?? null, title: String(r.title),
      lastBought, qty: num(r.q), dueAt: r.due_at as Date, typicalDays: num(r.days), lastOrderAny: lastAny,
      orderedSince: lastAny.getTime() - lastBought.getTime() > 2 * 86_400_000, otherDue: 0,
    });
  }
  // Coming up soonest first, then the ones already past their usual time, most recent first.
  const now = Date.now();
  return [...byCustomer.values()]
    .sort((a, b) => { const pa = a.dueAt.getTime() < now ? 1 : 0, pb = b.dueAt.getTime() < now ? 1 : 0; return pa - pb || (pa ? b.dueAt.getTime() - a.dueAt.getTime() : a.dueAt.getTime() - b.dueAt.getTime()); })
    .slice(0, opts.limit ?? 500);
}
