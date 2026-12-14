// Shoppers our tracking kept recognizing where a browser on its own would have lost them,
// and what we passed on to Klaviyo and Google, counted from our own database.
import { prisma } from "../db";
import { HUMAN } from "../site/common";
import { utcBounds, type Range } from "../tz";

export async function identityLift(range: Range) {
  const b = utcBounds(range);
  const [[joined], keys, [returns], [klaviyo], [google]] = await Promise.all([
    // Shoppers seen in the range on more than one browser or device that we joined into one person.
    prisma.$queryRaw<{ people: number; browsers: number }[]>`
      WITH p AS (SELECT DISTINCT v."personId" FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId"
                  WHERE s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND v."personId" IS NOT NULL AND ${HUMAN}),
           c AS (SELECT p."personId", (SELECT COUNT(*) FROM "Visitor" x WHERE x."personId" = p."personId") n FROM p)
      SELECT COUNT(*) FILTER (WHERE n > 1)::int people, COALESCE(SUM(n) FILTER (WHERE n > 1), 0)::int browsers FROM c`,
    // New ways we recognized someone, by kind, first seen in the range.
    prisma.$queryRaw<{ kind: string; n: number }[]>`
      SELECT kind, COUNT(*)::int n FROM "IdentityKey" WHERE "firstSeen" >= ${b.gte} AND "firstSeen" < ${b.lt} GROUP BY kind`,
    // Visits in the range by a browser whose previous visit was more than 7 days earlier, still under the same id.
    // On Safari and iPhones, cookies set by a page's script are wiped after 7 days without a visit.
    prisma.$queryRaw<{ all: number; apple: number }[]>`
      SELECT COUNT(*)::int "all", COUNT(*) FILTER (WHERE s.os = 'iOS' OR s.browser = 'Safari')::int apple
        FROM "WebSession" s
        JOIN LATERAL (SELECT MAX(p."startedAt") prev FROM "WebSession" p WHERE p."visitorId" = s."visitorId" AND p."startedAt" < s."startedAt") l ON true
       WHERE s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND ${HUMAN} AND l.prev < s."startedAt" - interval '7 days'`,
    prisma.$queryRaw<{ visits: number; visitors: number }[]>`
      SELECT COUNT(*)::int visits, COUNT(DISTINCT s."visitorId")::int visitors FROM "WebSession" s
       WHERE s."klaviyoAt" IS NOT NULL AND s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt}`,
    // Purchases we sent to Google in the range, and how many carried a Google ad click id our tracking caught.
    prisma.$queryRaw<{ sent: number; withClick: number; withEmail: number; first: Date | null }[]>`
      SELECT COUNT(*)::int sent,
             COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "WebSession" s WHERE s."visitorId" = o."visitorId" AND s."clickIdType" = 'gclid'
                                             AND s."startedAt" <= o."processedAt" AND s."startedAt" > o."processedAt" - interval '90 days'))::int "withClick",
             COUNT(o."emailHash")::int "withEmail", MIN(a."sentAt") first
        FROM "AdConversionSent" a JOIN "Order" o ON o.id = a."orderId"
       WHERE a.platform = 'google' AND a.ok AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt}`,
  ]);
  const k = Object.fromEntries(keys.map((x) => [x.kind, x.n])) as Record<string, number>;
  return { joined, keys: k, returns, klaviyo, google };
}

/** When our own tracking started recording visits (the first visitor we stored). */
export async function trackingStart(): Promise<Date | null> {
  return (await prisma.visitor.aggregate({ _min: { firstSeen: true } }))._min.firstSeen ?? null;
}
