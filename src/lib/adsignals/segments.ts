// The audiences, worked out from the store's own orders and the pixel. Each member is the
// SHA-256 of the trimmed, lower-cased email (Order.emailHash, Person.emailHash), which is
// exactly the format Meta and Google ask for. No names, emails or addresses leave the database.
//
// Always left out: customers who asked Shopify not to sell or share their data, customers whose
// flag has not been checked yet, deleted customers, and anyone outside the US.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { AUDIENCE_CHANNELS } from "./config";
import { CERTAIN, NOT_REFUSED } from "../signal-match";

export type SegmentKey = "buyers_2y" | "big_spenders" | "lapsed" | "recent_30d" | "repeat" | "close_to_buying";
export type Segment = { key: SegmentKey; name: string; use: string; rule: string };

export const SEGMENTS: Segment[] = [
  { key: "big_spenders", name: "Big spenders", use: "Lookalike seed and VIP offers", rule: "Top 10% of buyers by what they spent in the last 2 years" },
  { key: "repeat", name: "Repeat buyers", use: "Lookalike seed", rule: "Ordered 2 or more times in the last 2 years" },
  { key: "lapsed", name: "Lapsed buyers", use: "Win-back ads", rule: "Last order 3 to 12 months ago" },
  { key: "close_to_buying", name: "Close to buying", use: "Retargeting", rule: "Added to cart or started checkout in the last 14 days, known email, no order since" },
  { key: "recent_30d", name: "Bought in last 30 days", use: "Exclude from prospecting and win-back", rule: "Ordered in the last 30 days" },
  { key: "buyers_2y", name: "All buyers, 2 years", use: "Exclude from new-customer campaigns", rule: "Ordered in the last 2 years" },
];
export const segment = (k: string) => SEGMENTS.find((s) => s.key === k);

/** Fingerprints that must never be sent: opted out, deleted in Shopify, or not checked yet. */
const BLOCKED = Prisma.sql`
  SELECT cu."emailHash" AS h FROM "Customer" cu
  LEFT JOIN "CustomerPrivacy" cp ON cp."customerId" = cu.id
  WHERE cu."emailHash" IS NOT NULL AND (cp."customerId" IS NULL OR cp."dataSaleOptOut")`;

const buyers = (channels: string[]) => Prisma.sql`
  SELECT o."emailHash" AS h, max(o."processedAt") AS last, count(*)::int AS n, sum(o."netSales") AS spend,
         bool_or(coalesce(o.country, 'US') <> 'US') AS abroad
  FROM "Order" o
  WHERE o."emailHash" IS NOT NULL AND NOT o.test AND o."cancelledAt" IS NULL
    AND o."channelKey" = ANY(${channels}) AND o."processedAt" > now() - interval '730 days'
  GROUP BY o."emailHash"`;

function query(key: SegmentKey, channels: string[]): Prisma.Sql {
  if (key === "close_to_buying") {
    return Prisma.sql`
      SELECT DISTINCT p."emailHash" AS h FROM "Person" p
      JOIN "Visitor" v ON v."personId" = p.id
      JOIN "Event" e ON e."visitorId" = v.id
      WHERE p."emailHash" IS NOT NULL AND e.type IN ('add_to_cart', 'checkout_started') AND e.ts > now() - interval '14 days' AND ${CERTAIN} AND ${NOT_REFUSED}
        AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."emailHash" = p."emailHash" AND o."processedAt" > e.ts)
        AND p."emailHash" NOT IN (SELECT h FROM (${BLOCKED}) b)
        AND NOT EXISTS (SELECT 1 FROM "Order" o WHERE o."emailHash" = p."emailHash" AND coalesce(o.country, 'US') <> 'US')`;
  }
  const where = {
    buyers_2y: Prisma.sql`true`,
    big_spenders: Prisma.sql`spend >= (SELECT percentile_cont(0.9) WITHIN GROUP (ORDER BY spend) FROM b)`,
    lapsed: Prisma.sql`last < now() - interval '90 days' AND last > now() - interval '365 days'`,
    recent_30d: Prisma.sql`last > now() - interval '30 days'`,
    repeat: Prisma.sql`n >= 2`,
  }[key];
  return Prisma.sql`
    WITH b AS (${buyers(channels)})
    SELECT h FROM b WHERE NOT abroad AND h NOT IN (SELECT h FROM (${BLOCKED}) x) AND ${where}`;
}

async function short<T>(sql: Prisma.Sql, timeoutMs = 60_000): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${timeoutMs}`);
    return tx.$queryRaw<T>(sql);
  }, { timeout: timeoutMs + 5000 });
}

/** Members of one audience today. */
export async function members(key: SegmentKey): Promise<string[]> {
  const rows = await short<{ h: string }[]>(query(key, AUDIENCE_CHANNELS()));
  return rows.map((r) => r.h).filter((h) => /^[0-9a-f]{64}$/.test(h));
}

/** How many people each audience would hold, and how many were left out by the privacy rules. */
export async function preview() {
  const out: { key: SegmentKey; name: string; use: string; rule: string; count: number }[] = [];
  for (const s of SEGMENTS) out.push({ ...s, count: (await members(s.key)).length });
  const [held] = await short<{ optout: number; unchecked: number }[]>(Prisma.sql`
    SELECT count(*) FILTER (WHERE cp."dataSaleOptOut")::int AS optout, count(*) FILTER (WHERE cp."customerId" IS NULL)::int AS unchecked
    FROM "Customer" cu LEFT JOIN "CustomerPrivacy" cp ON cp."customerId" = cu.id
    WHERE cu."lastOrderAt" > now() - interval '730 days'
      AND EXISTS (SELECT 1 FROM "Order" o WHERE o."customerId" = cu.id AND o."channelKey" = ANY(${AUDIENCE_CHANNELS()}))`);
  return { segments: out, optedOut: held?.optout ?? 0, notCheckedYet: held?.unchecked ?? 0 };
}

/** Diff of what the platform has (last sent) and what it should have. */
export function diff(sent: Iterable<string>, want: Iterable<string>) {
  const a = new Set(sent), b = new Set(want);
  return { add: [...b].filter((h) => !a.has(h)), remove: [...a].filter((h) => !b.has(h)) };
}
