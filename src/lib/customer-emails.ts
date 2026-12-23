// Shopify customer ids to email hashes. Our own Customer table holds buyers only; somebody who signed up, or typed an
// email at checkout and left, is a customer in Shopify too. Those are looked up there. Only the hash is kept.
import { prisma } from "./db";
import { hashEmail } from "./identity";
import { shopifyGql } from "./integrations/shopify";

type Found = { id: string; email: string | null };
async function readShopify(ids: string[]): Promise<Found[]> {
  const out: Found[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const d = await shopifyGql<{ nodes: ({ legacyResourceId: string; defaultEmailAddress: { emailAddress: string | null } | null } | null)[] }>(
      `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Customer { legacyResourceId defaultEmailAddress { emailAddress } } } }`,
      { ids: ids.slice(i, i + 100).map((id) => `gid://shopify/Customer/${id}`) });
    for (const n of d.nodes) if (n?.legacyResourceId) out.push({ id: n.legacyResourceId, email: n.defaultEmailAddress?.emailAddress ?? null });
  }
  return out;
}

/** Email hash per customer id; a customer without an email is left out. */
export async function customerEmails(ids: string[], read = readShopify): Promise<Map<string, string>> {
  const want = [...new Set(ids)].filter((id) => /^\d{1,20}$/.test(id)), out = new Map<string, string>();
  if (!want.length) return out;
  for (const c of await prisma.customer.findMany({ where: { id: { in: want }, emailHash: { not: null } }, select: { id: true, emailHash: true } })) out.set(c.id, c.emailHash!);
  const missing = want.filter((id) => !out.has(id));
  if (missing.length) for (const c of await read(missing)) { const h = hashEmail(c.email); if (h) out.set(c.id, h); }
  return out;
}
