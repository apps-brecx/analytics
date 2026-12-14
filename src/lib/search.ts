// Search across everything the dashboard knows: orders, products and SKUs,
// customers, ads, email and SMS sends, discount codes, visitors and sales channels.
// One call returns grouped hits; each hit links to the page that shows the full record.
import { createHash } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { STORE_TZ } from "./tz";

export type Kind = "order" | "product" | "customer" | "ad" | "email" | "code" | "visitor" | "channel";
export type Hit = { kind: Kind; id: string; title: string; sub: string; meta?: string; flag?: string; href: string };
export type Group = { kind: Kind; label: string; hits: Hit[]; total: number };
export type SearchResult = { q: string; groups: Group[]; locked: boolean; count: number };

export const GROUP_LABEL: Record<Kind, string> = {
  order: "Orders", product: "Products & SKUs", customer: "Customers", ad: "Campaigns & ads", email: "Email & SMS", code: "Discount codes", visitor: "Visitors & visits", channel: "Sales channels",
};
/** Record types that show one shopper's activity. Only the owner's browser may search or open these. */
export const PRIVATE_KINDS: Kind[] = ["order", "customer", "visitor", "code"];

export type Parsed = {
  raw: string;        // trimmed, at most 80 characters
  term: string;       // without a leading '#'
  like: string;       // term escaped for LIKE, wrapped in %
  email: string | null; // lower-cased when the whole query is an email address
  digits: string | null; // the term when it is only digits
};

/** Turn what was typed into the pieces each lookup needs. */
export function parseQuery(input: string | null | undefined): Parsed | null {
  const raw = (input ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const term = raw.replace(/^#\s*/, "");
  if (term.length < 2) return null;
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(term) ? term.toLowerCase() : null;
  return { raw, term, like: `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, email, digits: /^\d+$/.test(term) ? term : null };
}

/** Same fingerprint the order sync stores: SHA-256 of the lower-cased address. Emails themselves are never saved. */
export const emailFingerprint = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

export const orderHref = (id: string) => `/orders/${encodeURIComponent(id)}`;
export const customerHref = (id: string) => `/customers/${encodeURIComponent(id)}`;
export const adHref = (id: string) => `/ads/${encodeURIComponent(id)}`;
/** Products in the catalogue open by id; lines sold with no catalogue product open by SKU or by title. */
export function productHref(key: { productId?: string | null; sku?: string | null; title?: string | null }): string {
  if (key.productId) return `/products/${encodeURIComponent(key.productId)}${key.sku ? `?sku=${encodeURIComponent(key.sku)}` : ""}`;
  if (key.sku) return `/products/sku?sku=${encodeURIComponent(key.sku)}`;
  return `/products/item?title=${encodeURIComponent(key.title ?? "")}`;
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, month: "short", day: "numeric", year: "numeric" });
export const usd = (v: unknown) => money.format(Number(v ?? 0));
export const dateShort = (d: Date) => dayFmt.format(d);
const n = (v: unknown) => (v == null ? 0 : Number(v));
const plural = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
const PLATFORM: Record<string, string> = { meta: "Meta", google: "Google Ads", tiktok: "TikTok", klaviyo: "Klaviyo" };
const LEVEL: Record<string, string> = { campaign: "Campaign", adset: "Ad set", ad: "Ad" };

type Row = Record<string, unknown>;

// ---------------------------------------------------------------- orders

function orderHit(r: Row): Hit {
  const flag = r.cancelledAt ? "Cancelled" : n(r.returns) > 0 ? "Refunded" : r.test ? "Test" : undefined;
  return {
    kind: "order", id: String(r.id), title: String(r.name), href: orderHref(String(r.id)),
    sub: `${dateShort(r.processedAt as Date)} · ${r.channelName} · ${plural(n(r.units), "item")}${r.why ? ` · ${r.why}` : ""}`, meta: usd(r.totalSales), flag,
  };
}

async function findOrders(p: Parsed, limit: number): Promise<{ hits: Hit[]; total: number }> {
  if (p.email) {
    const h = emailFingerprint(p.email);
    const [rows, total] = await Promise.all([
      prisma.order.findMany({ where: { emailHash: h }, orderBy: { processedAt: "desc" }, take: limit, select: { id: true, name: true, processedAt: true, channelName: true, units: true, totalSales: true, cancelledAt: true, returns: true, test: true } }),
      prisma.order.count({ where: { emailHash: h } }),
    ]);
    return { hits: rows.map((r) => orderHit(r as unknown as Row)), total };
  }
  const t = p.term, hash = `#${t}`;
  // Exact matches first (order number, Shopify id, tracking number, discount code, tag), then numbers that contain the digits typed.
  const conds: Prisma.Sql[] = [
    Prisma.sql`o.name ILIKE ${hash} OR o.name ILIKE ${t}`,
    Prisma.sql`o.id = ${t} OR o."checkoutToken" = ${t}`,
    Prisma.sql`o.id IN (SELECT l."orderId" FROM "ShippingLabel" l WHERE l."orderId" IS NOT NULL AND (lower(l.tracking) = lower(${t}) OR l."veeqoOrderId" = ${t}))`,
    Prisma.sql`EXISTS (SELECT 1 FROM unnest(o."discountCodes") c WHERE lower(c) = lower(${t}))`,
    Prisma.sql`EXISTS (SELECT 1 FROM unnest(o.tags) g WHERE lower(g) = lower(${t}))`,
  ];
  if (t.length >= 3) conds.push(Prisma.sql`o.name ILIKE ${p.like}`);
  const rank = Prisma.sql`CASE WHEN o.name ILIKE ${hash} OR o.name ILIKE ${t} OR o.id = ${t} THEN 0 WHEN o.name ILIKE ${p.like} THEN 2 ELSE 1 END`;
  const why = Prisma.sql`CASE
      WHEN o.name ILIKE ${hash} OR o.name ILIKE ${t} OR o.name ILIKE ${p.like} THEN NULL
      WHEN o.id = ${t} THEN 'Shopify order id'
      WHEN EXISTS (SELECT 1 FROM unnest(o."discountCodes") c WHERE lower(c) = lower(${t})) THEN 'used this code'
      WHEN EXISTS (SELECT 1 FROM unnest(o.tags) g WHERE lower(g) = lower(${t})) THEN 'has this tag'
      WHEN o."checkoutToken" = ${t} THEN 'checkout id'
      ELSE 'tracking number' END`;
  const where = Prisma.join(conds.map((c) => Prisma.sql`(${c})`), " OR ");
  // One pass over the orders: the total comes with the rows.
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT o.id, o.name, o."processedAt", o."channelName", o.units, o."totalSales", o."cancelledAt", o.returns, o.test, ${why} why, COUNT(*) OVER()::int total
      FROM "Order" o WHERE ${where} ORDER BY ${rank}, o."processedAt" DESC LIMIT ${limit}`;
  return { hits: rows.map(orderHit), total: n(rows[0]?.total) };
}

// ---------------------------------------------------------------- products

async function findProducts(p: Parsed, limit: number, deep: boolean): Promise<{ hits: Hit[]; total: number }> {
  if (p.email) return { hits: [], total: 0 };
  const t = p.term;
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT pr.id, pr.title, pr.status, pr."productType",
           (SELECT COUNT(*)::int FROM "Variant" v WHERE v."productId" = pr.id) variants,
           (SELECT SUM(v.inventory)::int FROM "Variant" v WHERE v."productId" = pr.id) stock,
           (SELECT MIN(v.price) FROM "Variant" v WHERE v."productId" = pr.id) price,
           (SELECT v.sku FROM "Variant" v WHERE v."productId" = pr.id AND v.sku ILIKE ${p.like} ORDER BY (lower(v.sku) = lower(${t})) DESC, v.sku LIMIT 1) "hitSku",
           (SELECT v.sku FROM "Variant" v WHERE v."productId" = pr.id AND v.sku IS NOT NULL ORDER BY v.id LIMIT 1) "anySku",
           COUNT(*) OVER()::int total
      FROM "Product" pr
     WHERE pr.title ILIKE ${p.like} OR pr.handle ILIKE ${p.like} OR pr.id = ${t}
        OR EXISTS (SELECT 1 FROM "Variant" v WHERE v."productId" = pr.id AND (v.sku ILIKE ${p.like} OR v.id = ${t}))
     ORDER BY (pr.id = ${t} OR EXISTS (SELECT 1 FROM "Variant" v WHERE v."productId" = pr.id AND lower(v.sku) = lower(${t}))) DESC,
              (lower(pr.title) = lower(${t})) DESC, (pr.title ILIKE ${`${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}) DESC, (pr.status = 'ACTIVE') DESC, pr.title
     LIMIT ${limit}`;
  const hits: Hit[] = rows.map((r) => {
    const sku = (r.hitSku ?? (n(r.variants) === 1 ? r.anySku : null)) as string | null;
    const bits = [r.hitSku ? `SKU ${r.hitSku}` : n(r.variants) > 1 ? plural(n(r.variants), "variant") : sku ? `SKU ${sku}` : null, r.stock == null ? null : `${n(r.stock).toLocaleString("en-US")} in stock`].filter(Boolean);
    return {
      kind: "product", id: String(r.id), title: String(r.title), sub: bits.join(" · ") || "Product",
      meta: r.price == null ? undefined : usd(r.price), flag: r.status && r.status !== "ACTIVE" ? String(r.status).charAt(0) + String(r.status).slice(1).toLowerCase() : undefined,
      href: productHref({ productId: String(r.id), sku: r.hitSku as string | null }),
    };
  });
  let total = n(rows[0]?.total);
  // Things that sold but are not in the catalogue any more (deleted products, custom lines). Slower, so only on the full results page.
  if (deep && hits.length < limit) {
    const extra = await prisma.$queryRaw<Row[]>`
      SELECT MAX(l.sku) sku, MAX(l.title) title, COUNT(DISTINCT l."orderId")::int orders, MAX(o."processedAt") last
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
       WHERE (l.sku ILIKE ${p.like} OR l.title ILIKE ${p.like})
         AND (l."productId" IS NULL OR NOT EXISTS (SELECT 1 FROM "Product" pr WHERE pr.id = l."productId"))
       GROUP BY COALESCE(lower(l.sku), l.title) ORDER BY 3 DESC LIMIT ${limit - hits.length}`;
    for (const r of extra) {
      hits.push({
        kind: "product", id: String(r.sku ?? r.title), title: String(r.title), flag: "Not in catalogue",
        sub: `${r.sku ? `SKU ${r.sku} · ` : ""}in ${plural(n(r.orders), "order")} · last sold ${dateShort(r.last as Date)}`,
        href: productHref({ sku: r.sku as string | null, title: r.title as string }),
      });
    }
    total += extra.length;
  }
  return { hits, total };
}

// ---------------------------------------------------------------- customers

async function findCustomers(p: Parsed, limit: number): Promise<{ hits: Hit[]; total: number }> {
  const where: Prisma.CustomerWhereInput | null = p.email ? { emailHash: emailFingerprint(p.email) } : p.digits && p.digits.length >= 6 ? { id: p.digits } : !p.digits && p.term.length >= 3 ? { tags: { has: p.term } } : null;
  if (!where) return { hits: [], total: 0 };
  const [rows, total] = await Promise.all([prisma.customer.findMany({ where, orderBy: { totalSpent: "desc" }, take: limit }), prisma.customer.count({ where })]);
  return {
    total,
    hits: rows.map((c) => ({
      kind: "customer" as const, id: c.id, title: p.email ? p.email : `Customer ${c.id}`, href: customerHref(c.id), meta: usd(c.totalSpent),
      sub: `${plural(c.ordersCount, "order")}${c.firstOrderAt ? ` · first on ${dateShort(c.firstOrderAt)}` : ""}${c.lastOrderAt && c.ordersCount > 1 ? ` · last on ${dateShort(c.lastOrderAt)}` : ""}`,
    })),
  };
}

// ---------------------------------------------------------------- ads, email, codes, visitors, channels

async function findAds(p: Parsed, limit: number): Promise<{ hits: Hit[]; total: number }> {
  if (p.email) return { hits: [], total: 0 };
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT a.id, a.name, a.platform, a.level, a.status, c.name campaign, COUNT(*) OVER()::int total,
           (SELECT COALESCE(SUM(s.spend), 0)::float8 FROM "AdStatDaily" s WHERE s.platform = a.platform AND s.date >= CURRENT_DATE - 30
              AND CASE a.level WHEN 'campaign' THEN s."campaignId" = a."externalId" WHEN 'adset' THEN s."adsetId" = a."externalId" ELSE s."adId" = a."externalId" END) spend
      FROM "AdEntity" a LEFT JOIN "AdEntity" c ON a.level <> 'campaign' AND c.platform = a.platform AND c.level = 'campaign' AND c."externalId" = a."campaignId"
     WHERE a.name ILIKE ${p.like} OR a."externalId" = ${p.term}
     ORDER BY (a."externalId" = ${p.term}) DESC, array_position(ARRAY['campaign','adset','ad'], a.level), 8 DESC, a.name LIMIT ${limit}`;
  return {
    total: n(rows[0]?.total),
    hits: rows.map((r) => ({
      kind: "ad" as const, id: String(r.id), title: String(r.name), href: adHref(String(r.id)),
      sub: `${PLATFORM[String(r.platform)] ?? r.platform} · ${LEVEL[String(r.level)] ?? r.level}${r.campaign ? ` in ${r.campaign}` : ""}`,
      meta: n(r.spend) > 0 ? `${usd(r.spend)} spent, 30 days` : undefined,
      flag: r.status && !/^(active|enabled|enable)$/i.test(String(r.status)) ? String(r.status).charAt(0).toUpperCase() + String(r.status).slice(1).toLowerCase().replace(/_/g, " ") : undefined,
    })),
  };
}

async function findEmail(p: Parsed, limit: number): Promise<{ hits: Hit[]; total: number }> {
  if (p.email) return { hits: [], total: 0 };
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT e.kind, e."externalId", MAX(e.name) name, MAX(e.channel) channel, MAX(e.date) last, SUM(e.recipients)::int recipients, SUM(e."platRevenue")::float8 revenue, COUNT(*) OVER()::int total
      FROM "EmailStatDaily" e WHERE e.name ILIKE ${p.like} OR e."externalId" = ${p.term}
     GROUP BY 1, 2 ORDER BY 5 DESC LIMIT ${limit}`;
  return {
    total: n(rows[0]?.total),
    hits: rows.map((r) => ({
      kind: "email" as const, id: `${r.kind}:${r.externalId}`, title: String(r.name), href: "/email",
      sub: `${r.channel === "sms" ? "SMS" : "Email"} ${r.kind === "flow" ? "flow" : "campaign"} · last sent ${dateShort(r.last as Date)} · ${n(r.recipients).toLocaleString("en-US")} recipients`,
      meta: n(r.revenue) > 0 ? `${usd(r.revenue)} claimed by Klaviyo` : undefined,
    })),
  };
}

async function findCodes(p: Parsed, limit: number): Promise<{ hits: Hit[]; total: number }> {
  if (p.email || p.term.length < 3) return { hits: [], total: 0 };
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT upper(c) code, COUNT(*)::int orders, SUM(o.discounts)::float8 discounts, SUM(o."netSales")::float8 sales, MAX(o."processedAt") last
      FROM "Order" o, unnest(o."discountCodes") c WHERE c ILIKE ${p.like} AND o."cancelledAt" IS NULL AND NOT o.test
     GROUP BY 1 ORDER BY (upper(c) = upper(${p.term})) DESC, 2 DESC LIMIT ${limit}`;
  return {
    total: rows.length,
    hits: rows.map((r) => ({
      kind: "code" as const, id: String(r.code), title: String(r.code), href: `/search?q=${encodeURIComponent(String(r.code))}&in=order`,
      sub: `Used on ${plural(n(r.orders), "order")} · ${usd(r.discounts)} given away · last used ${dateShort(r.last as Date)}`, meta: `${usd(r.sales)} net sales`,
    })),
  };
}

async function findVisitors(p: Parsed, limit: number): Promise<{ hits: Hit[]; total: number }> {
  const hits: Hit[] = [];
  if (p.email) {
    const person = await prisma.person.findUnique({ where: { emailHash: emailFingerprint(p.email) }, include: { visitors: { orderBy: { lastSeen: "desc" }, take: limit, include: { _count: { select: { sessions: true } } } } } });
    for (const v of person?.visitors ?? []) hits.push({ kind: "visitor", id: v.id, title: "Browser used by this shopper", sub: `${plural(v._count.sessions, "visit")} · last seen ${dateShort(v.lastSeen)}`, href: `/site/visitors/${v.id}` });
    return { hits, total: hits.length };
  }
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(p.term)) return { hits, total: 0 };
  const [v, s] = await Promise.all([
    prisma.visitor.findUnique({ where: { id: p.term }, include: { _count: { select: { sessions: true } } } }),
    prisma.webSession.findUnique({ where: { id: p.term }, select: { id: true, startedAt: true, pageviews: true, landingPage: true } }),
  ]);
  if (v) hits.push({ kind: "visitor", id: v.id, title: `Visitor ${v.id}`, sub: `${plural(v._count.sessions, "visit")} · first seen ${dateShort(v.firstSeen)} · last seen ${dateShort(v.lastSeen)}`, href: `/site/visitors/${v.id}` });
  if (s) hits.push({ kind: "visitor", id: s.id, title: `Visit ${s.id}`, sub: `${dateShort(s.startedAt)} · ${plural(s.pageviews, "page")} · landed on ${s.landingPage ?? "/"}`, href: `/site/sessions/${s.id}` });
  return { hits, total: hits.length };
}

async function findChannels(p: Parsed, limit: number): Promise<{ hits: Hit[]; total: number }> {
  if (p.email || p.digits) return { hits: [], total: 0 };
  const rows = await prisma.salesChannel.findMany({ where: { name: { contains: p.term, mode: "insensitive" } }, orderBy: { orderCount: "desc" }, take: limit });
  return {
    total: rows.length,
    hits: rows.map((c) => ({ kind: "channel" as const, id: c.key, title: c.name, sub: `Sales channel · ${plural(c.orderCount, "order")} all time${c.included ? "" : " · not counted in totals"}`, href: `/?ch=${encodeURIComponent(c.key)}` })),
  };
}

// ---------------------------------------------------------------- everything

const FINDERS: Record<Kind, (p: Parsed, limit: number, deep: boolean) => Promise<{ hits: Hit[]; total: number }>> = {
  order: findOrders, product: findProducts, customer: findCustomers, ad: findAds, email: findEmail, code: findCodes, visitor: findVisitors, channel: findChannels,
};
const ORDER: Kind[] = ["order", "product", "customer", "ad", "email", "code", "visitor", "channel"];

/**
 * Search every record type. `owner` says whether this browser may see single shoppers' records; when it
 * may not, those groups are left out and `locked` is true so the page can say why.
 * `only` narrows to one type (the "see all" links); `deep` adds the slower lookups for the full results page.
 */
export async function search(input: string | null | undefined, opts: { owner: boolean; limit?: number; only?: Kind | null; deep?: boolean }): Promise<SearchResult> {
  const p = parseQuery(input);
  if (!p) return { q: (input ?? "").trim(), groups: [], locked: false, count: 0 };
  const limit = opts.limit ?? 5;
  const kinds = ORDER.filter((k) => (!opts.only || k === opts.only) && (opts.owner || !PRIVATE_KINDS.includes(k)));
  const found = await Promise.all(kinds.map((k) => FINDERS[k](p, limit, Boolean(opts.deep)).catch(() => ({ hits: [] as Hit[], total: 0 }))));
  const groups = kinds.map((k, i) => ({ kind: k, label: GROUP_LABEL[k], hits: found[i].hits, total: Math.max(found[i].total, found[i].hits.length) })).filter((g) => g.hits.length);
  return { q: p.raw, groups, locked: !opts.owner, count: groups.reduce((a, g) => a + g.total, 0) };
}
