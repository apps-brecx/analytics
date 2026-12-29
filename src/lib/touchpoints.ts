// Where a visit came from, as a touchpoint for attribution. A visit counts only once a person shows up
// (lib/bot-score.ts HUMAN_PROOF), which is usually a moment after it starts, so the touchpoint is made at
// that moment, or when the bot score later decides the visit was a person after all. Between 2026-12-19 and
// 2026-12-23 it was made only for visits that had their proof in the very first message: 4 in 10 real
// visits never reached attribution. fillTouchpoints() finds any counted visit without one and adds it.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { classifyLanding, touchPlatform, type MarketingChannel } from "./channels";

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : null);

/** One visit's touchpoint, once. No row when an earlier visit of this browser carried the same ad click. */
export async function addTouchpoint(sessionId: string): Promise<boolean> {
  const s = await prisma.webSession.findUnique({ where: { id: sessionId }, select: { visitorId: true, startedAt: true, referrer: true, channel: true, source: true, clickIdType: true, campaign: true, clickId: true, adId: true } });
  if (!s) return false;
  if (await prisma.touchpoint.findFirst({ where: { sessionId, ts: s.startedAt }, select: { id: true } })) return false;
  const repeat = s.clickId ? await prisma.webSession.findFirst({ where: { visitorId: s.visitorId, clickId: s.clickId, startedAt: { lt: s.startedAt }, id: { not: sessionId } }, select: { id: true } }) : null;
  if (repeat) return false;
  // The landing address holds the ad's campaign and ad set ids; the visit row keeps only its names.
  const url = (await prisma.event.findFirst({ where: { sessionId, url: { not: null } }, orderBy: { ts: "asc" }, select: { url: true } }))?.url ?? "";
  const c = classifyLanding({ url, referrer: s.referrer });
  const q = (() => { try { return new URL(url).searchParams; } catch { return new URLSearchParams(); } })();
  // The id is made from the visit, so two messages arriving together can't make two.
  const made = await prisma.touchpoint.createMany({ skipDuplicates: true, data: [{
    id: `visit_${sessionId}`, personKey: s.visitorId, visitorId: s.visitorId, sessionId, ts: s.startedAt, channel: s.channel, platform: touchPlatform({ ...s, channel: s.channel as MarketingChannel }),
    campaignId: clip((c.channel === s.channel ? c.campaignId : null) || s.campaign, 200), adsetId: clip(q.get("adset_id"), 64), adId: s.adId,
  }] });
  if (made.count) await prisma.visitor.updateMany({ where: { id: s.visitorId, firstChannel: null }, data: { firstChannel: s.channel } });
  return made.count > 0;
}

/** Counted visits without a touchpoint (an ad click seen before doesn't get one). */
const MISSING = (from: Date) => Prisma.sql`
  FROM "WebSession" s
 WHERE s."startedAt" >= ${from} AND s."startedAt" < now() - interval '2 minutes' AND NOT s."isBot"
   AND NOT EXISTS (SELECT 1 FROM "Touchpoint" t WHERE t."sessionId" = s.id AND t.ts <= s."startedAt" + interval '1 second')
   AND (s."clickId" IS NULL OR NOT EXISTS (SELECT 1 FROM "WebSession" p WHERE p."visitorId" = s."visitorId" AND p."clickId" = s."clickId" AND p."startedAt" < s."startedAt"))`;

export async function touchpointGap(from: Date): Promise<{ visits: number; missing: number }> {
  const [[a], [b]] = await Promise.all([
    prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int n FROM "WebSession" s WHERE s."startedAt" >= ${from} AND s."startedAt" < now() - interval '2 minutes' AND NOT s."isBot"`,
    prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(*)::int n ${MISSING(from)}`,
  ]);
  return { visits: a.n, missing: b.n };
}

/** Adds what is missing in the last `days`, then `onOrders` gets the orders those browsers placed since, to credit again. */
export async function fillTouchpoints(opts: { days?: number; budgetMs?: number; onOrders?: (ids: string[]) => Promise<unknown> } = {}) {
  const stop = Date.now() + (opts.budgetMs ?? 60_000);
  const rows = await prisma.$queryRaw<{ id: string; visitorId: string }[]>`SELECT s.id, s."visitorId" ${MISSING(new Date(Date.now() - (opts.days ?? 14) * 86_400_000))} ORDER BY s."startedAt" LIMIT 3000`;
  let added = 0;
  const visitors = new Set<string>();
  for (const r of rows) {
    if (Date.now() > stop) break;
    if (await addTouchpoint(r.id)) { added++; visitors.add(r.visitorId); }
  }
  let orders = 0;
  if (visitors.size && opts.onOrders) {
    // Orders by the same person count too, whichever of their browsers they bought on.
    const o = await prisma.$queryRaw<{ id: string }[]>`
      SELECT o.id FROM "Order" o JOIN "Visitor" v ON v.id = o."visitorId"
       WHERE o."processedAt" >= now() - interval '30 days' AND (v.id = ANY(${[...visitors]})
          OR v."personId" IN (SELECT "personId" FROM "Visitor" WHERE id = ANY(${[...visitors]}) AND "personId" IS NOT NULL))`;
    orders = o.length;
    if (orders) await opts.onOrders(o.map((x) => x.id));
  }
  return { missing: rows.length, added, orders };
}
