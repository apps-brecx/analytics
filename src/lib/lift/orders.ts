// What our own tracking knows about each Online Store order beyond Shopify's own record of it.
//
// Shopify gives us, per order, its first and last visit before the order (time, landing page
// without the link's query string, referrer and UTM tags). Our pixel has every visit of the
// buyer, on every browser we know is theirs. Here the two are compared order by order:
//  - visits we saw that match neither of Shopify's two visits (more than 30 minutes apart);
//  - of those, the ones that came from a marketing source (an ad, an email, a partner...);
//  - orders where Shopify's record shows no source at all, but we saw one;
//  - orders where the buyer used more than one browser or device;
//  - Impact partner numbers, which only the link carries (Shopify's record drops the query string).
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { classifyLanding } from "../channels";
import type { ShopifyVisit, ShopifyVisits } from "../integrations/shopify";
import { HUMAN } from "../site/common";
import { utcBounds, type Range } from "../tz";

const DAY = 86_400_000;
const SAME_VISIT_MS = 30 * 60_000;
/** How far back before an order our visits are looked at (same as the default attribution window). */
export const LOOKBACK_DAYS = 30;

/** url: the visit's full first address (only loaded for affiliate visits, to read the partner number). */
export type OurVisit = { at: number; channel: string; visitorId: string; url: string | null };
export type ShopVisit = { at: number; channel: string };

export type OrderLift = {
  id: string; name: string; at: Date; net: number;
  /** Shopify's visits for this order (0, 1 or 2) and their channels. */
  shop: ShopVisit[];
  /** Every visit we saw before the order (within LOOKBACK_DAYS). */
  ours: number;
  browsers: number;
  /** Our visits that are neither of Shopify's two. */
  extraVisits: number;
  /** Of those, the ones from a marketing source, by channel (one entry per visit). */
  extraSourced: { at: number; channel: string }[];
  /** Shopify's record shows no source; we saw one. Our channels, oldest first. */
  foundSource: string[] | null;
  /** Impact partner number from the link, which Shopify's record does not keep. */
  partner: string | null;
};

/** One of Shopify's recorded visits classified with the same rules as our own visits. */
export function shopVisit(v: ShopifyVisit | null): ShopVisit | null {
  if (!v) return null;
  const at = Date.parse(v.at);
  if (!Number.isFinite(at)) return null;
  let u: URL;
  try { u = new URL(v.url || "https://syruvia.com/"); } catch { u = new URL("https://syruvia.com/"); }
  for (const [k, x] of Object.entries(v.utm ?? {})) u.searchParams.set(`utm_${k}`, x);
  return { at, channel: classifyLanding({ url: u.toString(), referrer: v.ref }).channel };
}

/** Shopify's visits for an order: first and last (one when they are the same visit); the landing page when no visits were kept. */
export function shopVisitsOf(o: { processedAt: Date; visits: unknown; landingSite: string | null; referringSite: string | null }): ShopVisit[] {
  const v = o.visits as ShopifyVisits | null;
  if (!v) return o.landingSite ? [{ at: o.processedAt.getTime() - 60_000, channel: classifyLanding({ url: o.landingSite, referrer: o.referringSite }).channel }] : [];
  const out: ShopVisit[] = [];
  for (const x of [shopVisit(v.first), shopVisit(v.last)]) if (x && !out.some((y) => y.at === x.at)) out.push(x);
  return out;
}

const partnerOf = (url: string | null) => { try { return url ? new URL(url).searchParams.getAll("irpid").filter(Boolean).pop() ?? null : null; } catch { return null; } };

/** Compare our visits with Shopify's record for one order. Pure, so it can be tested. */
export function compareOrder(shop: ShopVisit[], ours: OurVisit[]): Omit<OrderLift, "id" | "name" | "at" | "net"> {
  const sorted = [...ours].sort((a, b) => a.at - b.at);
  const extra = sorted.filter((o) => !shop.some((s) => Math.abs(o.at - s.at) <= SAME_VISIT_MS));
  const extraSourced = extra.filter((o) => o.channel !== "direct").map((o) => ({ at: o.at, channel: o.channel }));
  const shopHasSource = shop.some((s) => s.channel !== "direct");
  const ourSources = [...new Set(sorted.filter((o) => o.channel !== "direct").map((o) => o.channel))];
  const partner = sorted.filter((o) => o.channel === "affiliate").map((o) => partnerOf(o.url)).filter(Boolean).pop() ?? null;
  return {
    shop, ours: sorted.length, browsers: new Set(sorted.map((o) => o.visitorId)).size,
    extraVisits: extra.length, extraSourced,
    foundSource: !shopHasSource && ourSources.length ? ourSources : null,
    partner,
  };
}

type Row = { id: string; name: string; at: Date; net: number; visits: unknown; landingSite: string | null; referringSite: string | null; ours: { at: string; channel: string; v: string; url: string | null }[] | null };

/**
 * Every Online Store order in the range that our pixel tied to a shopper, compared with Shopify's record.
 * Also returns how many Online Store orders there were in all, and how many our pixel tied to a shopper.
 */
export async function orderLift(range: Range) {
  const b = utcBounds(range);
  const [[tot], rows] = await Promise.all([
    prisma.$queryRaw<{ orders: number; tracked: number; sales: number }[]>`
      SELECT COUNT(*)::int orders, COUNT("visitorId")::int tracked, COALESCE(SUM("netSales"), 0)::float sales FROM "Order"
       WHERE "channelKey" = 'online_store' AND NOT test AND "cancelledAt" IS NULL AND "processedAt" >= ${b.gte} AND "processedAt" < ${b.lt}`,
    prisma.$queryRaw<Row[]>`
      WITH o AS (
        SELECT o.id, o.name, o."processedAt" at, o."netSales"::float net, o.visits, o."landingSite", o."referringSite", o."visitorId", v."personId"
          FROM "Order" o LEFT JOIN "Visitor" v ON v.id = o."visitorId"
         WHERE o."channelKey" = 'online_store' AND NOT o.test AND o."cancelledAt" IS NULL AND o."visitorId" IS NOT NULL
           AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt}),
      -- Every browser of each buyer, listed first so visits are read by browser (an OR here made Postgres scan every visit).
      b AS (SELECT o.id oid, o."visitorId" vid FROM o UNION SELECT o.id, x.id FROM o JOIN "Visitor" x ON x."personId" = o."personId")
      SELECT o.id, o.name, o.at, o.net, o.visits, o."landingSite", o."referringSite",
        (SELECT json_agg(json_build_object('at', s."startedAt", 'channel', s.channel, 'v', s."visitorId", 'url', CASE WHEN s.channel = 'affiliate' THEN (SELECT e.url FROM "Event" e WHERE e."sessionId" = s.id ORDER BY e.ts LIMIT 1) END))
           FROM b JOIN "WebSession" s ON s."visitorId" = b.vid
          WHERE b.oid = o.id AND s."startedAt" <= o.at AND s."startedAt" > o.at - ${Prisma.raw(`interval '${LOOKBACK_DAYS} days'`)} AND ${HUMAN}) ours
        FROM o ORDER BY o.at DESC`,
  ]);
  const orders: OrderLift[] = rows.map((r) => ({
    id: String(r.id), name: r.name, at: r.at, net: Number(r.net),
    ...compareOrder(shopVisitsOf({ processedAt: r.at, visits: r.visits, landingSite: r.landingSite, referringSite: r.referringSite }),
      (r.ours ?? []).map((s) => ({ at: Date.parse(s.at), channel: s.channel, visitorId: s.v, url: s.url }))),
  }));
  return { orders: tot.orders, tracked: tot.tracked, sales: tot.sales, rows: orders };
}

export type LiftSummary = ReturnType<typeof summarize>;

/** Totals for the page: orders and sales with each kind of extra knowledge, and extra sourced visits by channel. */
export function summarize(rows: OrderLift[]) {
  const pick = (f: (o: OrderLift) => boolean) => { const r = rows.filter(f); return { orders: r.length, sales: r.reduce((a, o) => a + o.net, 0) }; };
  const byChannel = new Map<string, { visits: number; orders: Set<string> }>();
  for (const o of rows) for (const v of o.extraSourced) {
    const c = byChannel.get(v.channel) ?? { visits: 0, orders: new Set<string>() };
    c.visits++; c.orders.add(o.id); byChannel.set(v.channel, c);
  }
  return {
    any: pick((o) => o.extraVisits > 0 || o.browsers > 1 || !!o.foundSource || !!o.partner),
    extraVisits: { ...pick((o) => o.extraVisits > 0), visits: rows.reduce((a, o) => a + o.extraVisits, 0) },
    extraSourced: { ...pick((o) => o.extraSourced.length > 0), visits: rows.reduce((a, o) => a + o.extraSourced.length, 0) },
    foundSource: pick((o) => !!o.foundSource),
    multiBrowser: pick((o) => o.browsers > 1),
    partner: pick((o) => !!o.partner),
    channels: [...byChannel].map(([channel, c]) => ({ channel, visits: c.visits, orders: c.orders.size })).sort((a, b) => b.visits - a.visits),
  };
}

export const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
