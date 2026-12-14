// Customer contact details (name, email, phone) from Shopify, kept so the owner can search by any
// part of them. They are shown and searchable only in the owner's browser (see PRIVATE_KINDS in search.ts).
//
// Reads Shopify's customers by last update, 250 at a time, from a saved point, and only touches customers
// we already have from orders. Names and phone numbers are protected customer data: if the app is not
// allowed to read them, Shopify refuses the query, and this falls back to emails alone and says so.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { indexCustomers } from "../search-index";
import { shopifyGql } from "./shopify";

const PAGE = 250;
const FULL = "legacyResourceId updatedAt firstName lastName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber }";
const EMAIL_ONLY = "legacyResourceId updatedAt defaultEmailAddress { emailAddress }";

type Node = { legacyResourceId: string; updatedAt: string; firstName?: string | null; lastName?: string | null; defaultEmailAddress?: { emailAddress?: string | null } | null; defaultPhoneNumber?: { phoneNumber?: string | null } | null };
type Cursor = { since: string | null; after: string | null; lastSeen: string | null; emailOnly?: boolean; reason?: string };

const KEY = "shopify_contacts";
const clean = (v?: string | null) => (v ?? "").trim() || null;

export async function syncContacts(opts: { budgetMs?: number } = {}) {
  const t0 = Date.now(), budget = opts.budgetMs ?? 40_000;
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const cur: Cursor = { since: null, after: null, lastSeen: null, ...((row?.value as Cursor | null) ?? {}) };
  let pages = 0, updated = 0;
  while (Date.now() - t0 < budget) {
    const fields = cur.emailOnly ? EMAIL_ONLY : FULL;
    const q = `query($after: String, $q: String) { customers(first: ${PAGE}, after: $after, sortKey: UPDATED_AT, query: $q) { pageInfo { hasNextPage endCursor } nodes { ${fields} } } }`;
    let d: { customers: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } };
    try {
      d = await shopifyGql(q, { after: cur.after, q: cur.since ? `updated_at:>='${cur.since}'` : null });
    } catch (e) {
      const msg = (e as Error).message;
      if (!cur.emailOnly && /access|approved|protected|denied|permission/i.test(msg)) {
        cur.emailOnly = true; cur.reason = msg.slice(0, 300);
        console.error("[contacts] names and phones refused, keeping emails only:", msg);
        continue;
      }
      throw e;
    }
    const nodes = d.customers.nodes;
    if (nodes.length) {
      const rows = nodes.map((n) => Prisma.sql`(${n.legacyResourceId}, ${clean(n.firstName)}, ${clean(n.lastName)}, ${clean(n.defaultEmailAddress?.emailAddress)}, ${clean(n.defaultPhoneNumber?.phoneNumber)})`);
      const ids = await prisma.$queryRaw<{ id: string }[]>`
        UPDATE "Customer" c SET
          "firstName" = CASE WHEN ${Boolean(cur.emailOnly)} THEN c."firstName" ELSE v.first END,
          "lastName" = CASE WHEN ${Boolean(cur.emailOnly)} THEN c."lastName" ELSE v.last END,
          email = COALESCE(v.email, c.email),
          phone = CASE WHEN ${Boolean(cur.emailOnly)} THEN c.phone ELSE v.phone END
        FROM (VALUES ${Prisma.join(rows)}) AS v(id, first, last, email, phone)
        WHERE c.id = v.id
        RETURNING c.id`;
      updated += ids.length;
      await indexCustomers(ids.map((r) => r.id)).catch((e) => console.error("[contacts] index", (e as Error).message));
      cur.lastSeen = nodes[nodes.length - 1].updatedAt;
    }
    pages++;
    if (d.customers.pageInfo.hasNextPage) cur.after = d.customers.pageInfo.endCursor;
    else { cur.since = cur.lastSeen ?? cur.since; cur.after = null; await save(cur); break; }
    await save(cur);
  }
  return { pages, updated, emailOnly: Boolean(cur.emailOnly), upTo: cur.lastSeen };
}

const save = (c: Cursor) => prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: c as Prisma.InputJsonValue }, update: { value: c as Prisma.InputJsonValue } });
