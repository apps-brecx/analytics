// One person, two customer accounts. Shoppers buy with one email and get the newsletter on another, and Shopify then has two
// customers for them. Without this, a correct match looks wrong ("a different email"). Two accounts are the same person when
// they share a phone number, or the first name together with the last name or the postcode. Somebody else in the same home
// (same last name and postcode, another first name) stays another person. Read from Shopify when needed, never stored.
import { prisma } from "./db";
import { shopifyGql } from "./integrations/shopify";

export type Account = { id: string; first: string | null; last: string | null; phone: string | null; zip: string | null };
const word = (s: string | null) => (s ?? "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const phone = (s: string | null) => { const d = (s ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
const both = (a: string, b: string) => a !== "" && a === b;

export function sameShopper(a: Account, b: Account): boolean {
  if (a.id === b.id || both(phone(a.phone), phone(b.phone))) return true;
  // an initial says too little
  return word(a.first).length > 1 && word(a.first) === word(b.first)
    && (both(word(a.last), word(b.last)) || both(word(a.zip).slice(0, 5), word(b.zip).slice(0, 5)));
}

export async function readAccounts(ids: string[]): Promise<Account[]> {
  const d = await shopifyGql<{ nodes: ({ legacyResourceId: string; firstName: string | null; lastName: string | null; defaultPhoneNumber: { phoneNumber: string } | null; defaultAddress: { zip: string | null } | null } | null)[] }>(
    `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Customer { legacyResourceId firstName lastName defaultPhoneNumber { phoneNumber } defaultAddress { zip } } } }`,
    { ids: ids.map((id) => `gid://shopify/Customer/${id}`) }, { patient: false });
  return d.nodes.flatMap((n) => n?.legacyResourceId ? [{ id: n.legacyResourceId, first: n.firstName, last: n.lastName, phone: n.defaultPhoneNumber?.phoneNumber ?? null, zip: n.defaultAddress?.zip ?? null }] : []);
}

/** The Shopify customers behind an email hash: buyers by their email, and whoever we saw signed in or checking out with it. */
export async function accountsOf(emailHash: string): Promise<string[]> {
  const [buyers, seen] = await Promise.all([
    prisma.customer.findMany({ where: { emailHash }, select: { id: true }, take: 10 }),
    prisma.$queryRaw<{ value: string }[]>`SELECT k.value FROM "IdentityKey" k JOIN "Person" p ON p.id = k."personId" WHERE p."emailHash" = ${emailHash} AND k.kind = 'customer' LIMIT 10`,
  ]);
  return [...new Set([...buyers.map((c) => c.id), ...seen.map((k) => k.value)])].filter((id) => /^\d{1,20}$/.test(id));
}

/** Do any of these accounts belong to one person? */
export async function anySame(a: string[], b: string[], read = readAccounts): Promise<boolean> {
  if (!a.length || !b.length) return false;
  if (a.some((id) => b.includes(id))) return true;
  const all = await read([...new Set([...a, ...b])]);
  return all.some((x) => a.includes(x.id) && all.some((y) => b.includes(y.id) && sameShopper(x, y)));
}
