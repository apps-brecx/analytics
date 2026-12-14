// Shopify's "do not sell or share my personal information" flag (Customer.dataSaleOptOut).
// Checked for every store customer who could land in an audience, then re-checked weekly.
// A customer Shopify no longer has (deleted) is treated as opted out.
import { prisma } from "../db";
import { shopifyGql } from "../integrations/shopify";
import { AUDIENCE_CHANNELS } from "./config";

export async function refreshPrivacy(opts: { max?: number } = {}) {
  const max = opts.max ?? 6000;
  const due = await prisma.$queryRaw<{ id: string }[]>`
    SELECT cu.id FROM "Customer" cu LEFT JOIN "CustomerPrivacy" cp ON cp."customerId" = cu.id
    WHERE cu."lastOrderAt" > now() - interval '730 days' AND cu."emailHash" IS NOT NULL
      AND (cp."customerId" IS NULL OR cp."checkedAt" < now() - interval '7 days')
      AND EXISTS (SELECT 1 FROM "Order" o WHERE o."customerId" = cu.id AND o."channelKey" = ANY(${AUDIENCE_CHANNELS()}))
    ORDER BY cp."checkedAt" NULLS FIRST, cu."lastOrderAt" DESC LIMIT ${max}`;
  let checked = 0, optedOut = 0;
  for (let i = 0; i < due.length; i += 100) {
    const ids = due.slice(i, i + 100).map((r) => r.id);
    const d = await shopifyGql<{ nodes: ({ id: string; dataSaleOptOut: boolean } | null)[] }>(
      `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Customer { id dataSaleOptOut } } }`, { ids: ids.map((id) => `gid://shopify/Customer/${id}`) });
    const flag = new Map<string, boolean>();
    for (const n of d.nodes ?? []) if (n?.id) flag.set(n.id.split("/").pop()!, Boolean(n.dataSaleOptOut));
    const rows = ids.map((id) => ({ id, out: flag.has(id) ? flag.get(id)! : true }));
    optedOut += rows.filter((r) => r.out).length;
    await prisma.$executeRawUnsafe(
      `INSERT INTO "CustomerPrivacy" ("customerId", "dataSaleOptOut", "checkedAt") SELECT * FROM unnest($1::text[], $2::boolean[], array_fill(now()::timestamp, ARRAY[$3::int]))
       ON CONFLICT ("customerId") DO UPDATE SET "dataSaleOptOut" = EXCLUDED."dataSaleOptOut", "checkedAt" = EXCLUDED."checkedAt"`,
      rows.map((r) => r.id), rows.map((r) => r.out), rows.length);
    checked += rows.length;
  }
  return { checked, optedOut, left: due.length === max ? "more next run" : 0 };
}
