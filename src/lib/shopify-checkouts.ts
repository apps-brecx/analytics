// Shopify's abandoned checkouts, tied to our visits. Shopify saves a checkout once the shopper gives contact
// details (or is logged in). Our storefront script puts the visit id on the cart (_sa_sid), and Shopify copies cart
// attributes onto the checkout, so most match exactly; the rest match by the checkout token that our checkout
// pixel saw in the checkout's address. Used for the "Open in Shopify" links and the codes on a visit page.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { shopifyGql } from "./integrations/shopify";
import { customerEmails } from "./customer-emails";
import { linkVisitor } from "./identity";
import { trackingConfig } from "./tracking-config";

const CURSOR_KEY = "shopify_checkouts_cursor";
const FIRST_DAYS = 15; // recordings are kept 14 days

/** Store handle for admin.shopify.com links ("1afd15-57" from 1afd15-57.myshopify.com). */
export function storeHandle(shop = process.env.SHOPIFY_STORE_DOMAIN || "1afd15-57.myshopify.com"): string {
  return shop.replace(/^https?:\/\//, "").replace(/\.myshopify\.com.*$/, "") || "1afd15-57";
}
/** A record's page in Shopify admin. */
export function shopifyAdminUrl(kind: "customers" | "orders" | "checkouts", id: string | number): string {
  return `https://admin.shopify.com/store/${storeHandle()}/${kind}/${String(id).replace(/\D/g, "")}`;
}
/** The checkout token in a checkout or recovery address: /checkouts/cn/<token>/..., /checkouts/ac/<token>/recover. */
export function checkoutToken(url: string | null | undefined): string | null {
  const m = /\/checkouts\/(?:[a-z]{1,3}\/)?([A-Za-z0-9]{16,64})/.exec(url ?? "");
  return m ? m[1] : null;
}

type Node = {
  id: string; createdAt: string; updatedAt: string; completedAt: string | null; discountCodes: string[];
  customer: { id: string } | null; customAttributes: { key: string; value: string | null }[]; abandonedCheckoutUrl: string;
  totalPriceSet: { shopMoney: { amount: string } }; lineItems: { nodes: { quantity: number }[] };
};
const Q = `query($q: String!, $after: String) { abandonedCheckouts(first: 100, after: $after, query: $q, sortKey: ID) {
  pageInfo { hasNextPage endCursor }
  nodes { id createdAt updatedAt completedAt discountCodes customer { id } customAttributes { key value } abandonedCheckoutUrl
    totalPriceSet { shopMoney { amount } } lineItems(first: 50) { nodes { quantity } } } } }`;
const num = (gid: string | null | undefined) => (gid ? gid.replace(/\D/g, "") || null : null);

/** Read checkouts Shopify created or changed since the last run, and tie each to its visit. */
export async function syncShopifyCheckouts(opts: { budgetMs?: number } = {}) {
  const t0 = Date.now(), budget = opts.budgetMs ?? 60_000;
  const saved = (await prisma.setting.findUnique({ where: { key: CURSOR_KEY } }))?.value as { since?: string } | undefined;
  const since = saved?.since ?? new Date(Date.now() - FIRST_DAYS * 86400_000).toISOString();
  let after: string | null = null, maxUpdated = since, read = 0, linked = 0;
  do {
    const r: { abandonedCheckouts: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } } =
      await shopifyGql(Q, { q: `updated_at:>='${since}'`, after });
    for (const c of r.abandonedCheckouts.nodes) {
      read++;
      if (c.updatedAt > maxUpdated) maxUpdated = c.updatedAt;
      const id = num(c.id)!;
      const attr = (k: string) => c.customAttributes.find((a) => a.key === k)?.value || null;
      const token = checkoutToken(c.abandonedCheckoutUrl);
      const sessionId = await visitFor(attr("_sa_sid"), token, new Date(c.createdAt));
      const visitorId = attr("_sa_vid") ?? (sessionId ? (await prisma.webSession.findUnique({ where: { id: sessionId }, select: { visitorId: true } }))?.visitorId ?? null : null);
      if (sessionId) linked++;
      const data = {
        token, sessionId, visitorId, customerId: num(c.customer?.id), createdAt: new Date(c.createdAt), updatedAt: new Date(c.updatedAt),
        completedAt: c.completedAt ? new Date(c.completedAt) : null, discountCodes: c.discountCodes.slice(0, 10),
        total: new Prisma.Decimal(c.totalPriceSet.shopMoney.amount || 0), items: c.lineItems.nodes.reduce((a, l) => a + l.quantity, 0),
      };
      await prisma.shopifyCheckout.upsert({ where: { id }, create: { id, ...data }, update: data });
    }
    after = r.abandonedCheckouts.pageInfo.hasNextPage ? r.abandonedCheckouts.pageInfo.endCursor : null;
  } while (after && Date.now() - t0 < budget);
  // Only move on once every page was read, so nothing is skipped when the time ran out.
  if (!after) await prisma.setting.upsert({ where: { key: CURSOR_KEY }, create: { key: CURSOR_KEY, value: { since: maxUpdated } }, update: { value: { since: maxUpdated } } });
  // Checkouts saved before their visit's events arrived: try those again for a day.
  const open = await prisma.shopifyCheckout.findMany({ where: { sessionId: null, createdAt: { gte: new Date(Date.now() - 86400_000) } }, select: { id: true, token: true, createdAt: true }, take: 200 });
  for (const c of open) {
    const sessionId = await visitFor(null, c.token, c.createdAt);
    if (sessionId) { linked++; await prisma.shopifyCheckout.update({ where: { id: c.id }, data: { sessionId } }); }
  }
  return { read, linked, named: await nameCheckoutVisitors(), retried: open.length, done: !after, ms: Date.now() - t0 };
}

/** A checkout Shopify ties to a customer names the browser it was opened on ("Shopify checkouts" switch). */
export async function nameCheckoutVisitors(emailsOf = customerEmails): Promise<number> {
  if (!(await trackingConfig()).shopifyCheckouts) return 0;
  const rows = await prisma.$queryRaw<{ visitorId: string; customerId: string }[]>`
    SELECT DISTINCT ON (k."visitorId") k."visitorId", k."customerId" FROM "ShopifyCheckout" k
      JOIN "Visitor" v ON v.id = k."visitorId"
     WHERE k."createdAt" >= now() - interval '30 days' AND v."saidEmail" IS NULL AND v.internal IS NULL AND k."customerId" IS NOT NULL
     ORDER BY k."visitorId", k."updatedAt" DESC LIMIT 200`;
  const emails = await emailsOf(rows.map((r) => r.customerId));
  const known = rows.filter((r) => emails.has(r.customerId));
  for (const r of known) await linkVisitor(r.visitorId, [{ kind: "customer", value: r.customerId }, { kind: "email", value: emails.get(r.customerId)! }]);
  return known.length;
}

/** The visit a checkout belongs to: the cart's visit id if we have that visit, else the visit whose checkout steps carry the token. */
async function visitFor(sid: string | null, token: string | null, created: Date): Promise<string | null> {
  if (sid && /^[A-Za-z0-9_-]{8,64}$/.test(sid)) {
    const s = await prisma.webSession.findUnique({ where: { id: sid }, select: { id: true } });
    if (s) return s.id;
  }
  if (!token) return null;
  const from = new Date(created.getTime() - 6 * 3600_000), to = new Date(created.getTime() + 3600_000);
  const [e] = await prisma.$queryRaw<{ sid: string }[]>`SELECT "sessionId" sid FROM "Event"
    WHERE ts >= ${from} AND ts <= ${to} AND type IN ('checkout_started','checkout_contact_info_submitted','checkout_address_info_submitted','checkout_shipping_info_submitted','payment_info_submitted','checkout_completed')
      AND path LIKE ${"%/checkouts/%" + token + "%"}
    ORDER BY ("sessionId" LIKE 'ck%'), ts LIMIT 1`;
  return e?.sid ?? null;
}

/** Shopify records for one visit: its abandoned checkout (by visit, else by the checkout token its steps carry). */
export async function checkoutForVisit(sessionId: string, events: { type: string; path: string | null }[]) {
  let c = await prisma.shopifyCheckout.findFirst({ where: { sessionId }, orderBy: { updatedAt: "desc" } });
  if (!c) {
    const tokens = [...new Set(events.filter((e) => e.type.startsWith("checkout_") || e.type === "payment_info_submitted").map((e) => checkoutToken(e.path)).filter(Boolean) as string[])];
    if (tokens.length) c = await prisma.shopifyCheckout.findFirst({ where: { token: { in: tokens } }, orderBy: { updatedAt: "desc" } });
  }
  return c ? { id: c.id, customerId: c.customerId, total: c.total == null ? null : Number(c.total), codes: c.discountCodes, createdAt: c.createdAt, updatedAt: c.updatedAt, completedAt: c.completedAt } : null;
}
