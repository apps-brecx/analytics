import { Prisma } from "@prisma/client";
import { cached, timedQuery } from "./timed";
import { utcBounds, type Range } from "./tz";

/**
 * "After they buy": what website buyers did on the store after their order, from our own pixel.
 * A buyer counts every browser we tied to the same shopper (Person). Activity after the order is any
 * store page seen more than 30 s after it (Shopify's checkout and thank-you pages excluded, they
 * can't be recorded), in the same visit (they stayed on) or a later one.
 */
export type AfterRow = {
  orderId: string; orderName: string; at: Date; total: number; items: string | null;
  customerId: string | null; who: string | null;
  backAt: Date | null; visits: number; recorded: string | null; // newest recorded visit after the order
  stayed: boolean; channels: string[];
  products: boolean; cart: boolean; account: boolean; track: boolean; again: boolean;
};
export type AfterSummary = {
  buyers: number; cameBack: number; boughtAgain: number; visits: number; recordedVisits: number; medianHours: number | null;
  did: { products: number; cart: number; account: number; track: number; again: number };
  when: { stayed: number; sameDay: number; nextDay: number; twoThree: number; later: number };
  how: { channel: string; visits: number }[];
  rows: AfterRow[];
};

type Raw = {
  orderId: string; orderName: string; at: Date; total: number; items: string | null; customerId: string | null; who: string | null;
  backAt: Date | null; visits: number; recVisits: number; recorded: string | null; stayed: boolean; channels: string[] | null;
  products: boolean; cart: boolean; account: boolean; track: boolean; again: boolean;
};

const SQL = (gte: Date, lt: Date) => Prisma.sql`
  WITH o AS (
    SELECT o.id, o.name, o."processedAt" at, o."totalSales"::float total, o."customerId", o."visitorId", v."personId"
      FROM "Order" o LEFT JOIN "Visitor" v ON v.id = o."visitorId"
     WHERE o."channelKey" = 'online_store' AND NOT o.test AND o."cancelledAt" IS NULL AND o."visitorId" IS NOT NULL
       AND o."processedAt" >= ${gte} AND o."processedAt" < ${lt}
  ),
  vis AS (
    SELECT DISTINCT o.id oid, x.id vid FROM o JOIN "Visitor" x ON x.id = o."visitorId" OR (o."personId" IS NOT NULL AND x."personId" = o."personId")
  ),
  ses AS ( -- their visits that were still going after the order, or began after it
    SELECT vis.oid, s.id sid, s.channel, s."startedAt", (s."orderId" = o.id OR s."startedAt" <= o.at) same,
           EXISTS (SELECT 1 FROM "Replay" r WHERE r."sessionId" = s.id) rec
      FROM vis JOIN o ON o.id = vis.oid
      JOIN "WebSession" s ON s."visitorId" = vis.vid AND s."endedAt" > o.at + interval '30 seconds' AND s."startedAt" > o.at - interval '6 hours'
     WHERE NOT s."isBot" AND s.id NOT LIKE 'ck%'
  ),
  ev AS ( -- what they did on the store after the order
    SELECT ses.oid, ses.sid, ses.same, ses.rec, ses.channel, ses."startedAt", min(e.ts) first,
           bool_or(e.type = 'product_viewed') products, bool_or(e.type = 'add_to_cart') cart,
           bool_or(e.path LIKE '/account%') account,
           bool_or(e.path = '/pages/track-order' OR e.path ~ '^/(apps|a)/[^/]*track') track
      FROM ses JOIN o ON o.id = ses.oid
      JOIN "Event" e ON e."sessionId" = ses.sid AND e.ts > o.at + interval '30 seconds'
       AND e.type IN ('page_view', 'product_viewed', 'add_to_cart') AND e.path NOT LIKE '/checkouts%'
     GROUP BY 1, 2, 3, 4, 5, 6
  )
  SELECT o.id "orderId", o.name "orderName", o.at, o.total,
         (SELECT string_agg(t, ' + ') FROM (SELECT l.title t FROM "OrderLine" l WHERE l."orderId" = o.id ORDER BY l.quantity DESC, l.title LIMIT 3) z) items,
         o."customerId", NULLIF(TRIM(CONCAT_WS(' ', c."firstName", c."lastName")), '') who,
         min(ev.first) "backAt", count(ev.sid)::int visits, count(ev.sid) FILTER (WHERE ev.rec)::int "recVisits",
         (array_agg(ev.sid ORDER BY ev."startedAt" DESC) FILTER (WHERE ev.rec))[1] recorded,
         COALESCE(bool_or(ev.same), false) stayed,
         array_remove(array_agg(DISTINCT CASE WHEN ev.same THEN NULL ELSE COALESCE(ev.channel, 'direct') END), NULL) channels,
         COALESCE(bool_or(ev.products), false) products, COALESCE(bool_or(ev.cart), false) cart,
         COALESCE(bool_or(ev.account), false) account, COALESCE(bool_or(ev.track), false) track,
         EXISTS (SELECT 1 FROM "Order" o2 WHERE o2."channelKey" = 'online_store' AND NOT o2.test AND o2."cancelledAt" IS NULL AND o2."processedAt" > o.at
                   AND ((o."customerId" IS NOT NULL AND o2."customerId" = o."customerId") OR o2."visitorId" IN (SELECT vid FROM vis WHERE vis.oid = o.id))) again
    FROM o LEFT JOIN "Customer" c ON c.id = o."customerId" LEFT JOIN ev ON ev.oid = o.id
   GROUP BY o.id, o.name, o.at, o.total, o."customerId", c."firstName", c."lastName"`;

/** Pure summary of the per-order rows (tested on its own). */
export function summarize(raw: Raw[], channelVisits: Map<string, number>): AfterSummary {
  const back = raw.filter((r) => r.backAt);
  const hours = back.map((r) => (new Date(r.backAt!).getTime() - new Date(r.at).getTime()) / 3_600_000).sort((a, b) => a - b);
  const when = { stayed: 0, sameDay: 0, nextDay: 0, twoThree: 0, later: 0 };
  for (const r of back) {
    const h = (new Date(r.backAt!).getTime() - new Date(r.at).getTime()) / 3_600_000;
    if (r.stayed && h < 0.5) when.stayed++;
    else if (h < 24) when.sameDay++;
    else if (h < 48) when.nextDay++;
    else if (h < 96) when.twoThree++;
    else when.later++;
  }
  const rows: AfterRow[] = back
    .map((r) => ({ ...r, total: Number(r.total) || 0, channels: r.channels ?? [], recorded: r.recorded ?? null }))
    .sort((a, b) => new Date(b.backAt!).getTime() - new Date(a.backAt!).getTime());
  return {
    buyers: raw.length, cameBack: back.length, boughtAgain: raw.filter((r) => r.again).length,
    visits: back.reduce((s, r) => s + r.visits, 0), recordedVisits: back.reduce((s, r) => s + r.recVisits, 0),
    medianHours: hours.length ? hours[Math.floor((hours.length - 1) / 2)] : null,
    did: { products: back.filter((r) => r.products).length, cart: back.filter((r) => r.cart).length, account: back.filter((r) => r.account).length, track: back.filter((r) => r.track).length, again: back.filter((r) => r.again).length },
    when,
    how: [...channelVisits].map(([channel, visits]) => ({ channel, visits })).sort((a, b) => b.visits - a.visits),
    rows,
  };
}

export async function afterBuy(range: Range): Promise<AfterSummary> {
  const { gte, lt } = utcBounds(range);
  return cached(`after-buy:${range.from}:${range.to}`, 5 * 60_000, async () => {
    const raw = await timedQuery<Raw>(SQL(gte, lt), 30_000);
    // what brought them back, counted by visit (a visit they stayed on after buying counts as "stayed on")
    const ch = new Map<string, number>();
    const ids = raw.filter((r) => r.backAt).map((r) => r.orderId);
    if (ids.length) {
      const rows = await timedQuery<{ channel: string; n: number }>(Prisma.sql`
        WITH o AS (SELECT o.id, o."processedAt" at, o."visitorId", v."personId" FROM "Order" o LEFT JOIN "Visitor" v ON v.id = o."visitorId" WHERE o.id IN (${Prisma.join(ids)})),
        vis AS (SELECT DISTINCT o.id oid, x.id vid FROM o JOIN "Visitor" x ON x.id = o."visitorId" OR (o."personId" IS NOT NULL AND x."personId" = o."personId")),
        ses AS (SELECT DISTINCT s.id, CASE WHEN s."orderId" = o.id OR s."startedAt" <= o.at THEN 'stayed' ELSE COALESCE(s.channel, 'direct') END channel
                  FROM vis JOIN o ON o.id = vis.oid JOIN "WebSession" s ON s."visitorId" = vis.vid AND s."endedAt" > o.at + interval '30 seconds' AND s."startedAt" > o.at - interval '6 hours'
                 WHERE NOT s."isBot" AND s.id NOT LIKE 'ck%'
                   AND EXISTS (SELECT 1 FROM "Event" e WHERE e."sessionId" = s.id AND e.ts > o.at + interval '30 seconds' AND e.type = 'page_view' AND e.path NOT LIKE '/checkouts%'))
        SELECT channel, count(*)::int n FROM ses GROUP BY 1`, 30_000);
      for (const r of rows) ch.set(r.channel, r.n);
    }
    return summarize(raw, ch);
  });
}
