// Saved lists: a person's named group of records of one kind (orders, customers, products, ads, visitors or recordings).
//
// - A list belongs to whoever made it: the signed-in person, else this browser (lib/viewer.ts). Only they see it until they
//   press Share; a shared list shows for everyone who can open the dashboard, and only its maker can change or delete it.
// - Items are just record ids. Each list page reads the records fresh, so names and numbers are always current, and a record
//   that disappears (a deleted Shopify order) simply drops out of the table.
// - "This list vs everyone else" (listCompare) puts the list's averages next to the same averages for every record of that
//   kind, so you can see what makes the group different.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { HUMAN, visitorName } from "./site/common";
import { utcBounds, type Range } from "./tz";

export { KIND, LIST_KINDS, isKind, kindWord, type ListKind } from "./list-kinds";
import { isKind, type ListKind } from "./list-kinds";
import { visitSearches } from "./site/visit-search";
import { searchShort } from "./site/search-match";
import { campaignShort, visitCampaigns } from "./site/visit-campaign";
import { channelLabel } from "./channels";

/** The most items one list holds, and the most added in one go (keeps pages and the comparison quick). */
export const MAX_ITEMS = 5000;
const ID_OK = /^[A-Za-z0-9:_.\-]{1,120}$/;
export const cleanIds = (ids: unknown): string[] => (Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && ID_OK.test(x)))].slice(0, MAX_ITEMS) : []);
export const cleanListName = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 80) : "");

// ------------------------------------------------------------------ who sees what

export type ListSummary = { id: string; name: string; kind: ListKind; shared: boolean; mine: boolean; ownerName: string | null; count: number; updatedAt: Date };

/** Lists this viewer may open: their own, plus every shared one. Newest change first. */
export async function visibleLists(viewer: string | null, kind?: ListKind): Promise<ListSummary[]> {
  const where: Prisma.SavedListWhereInput = { OR: [...(viewer ? [{ ownerId: viewer }] : []), { shared: true }], ...(kind ? { kind } : {}) };
  const rows = await prisma.savedList.findMany({ where, orderBy: { updatedAt: "desc" }, include: { _count: { select: { items: true } } } });
  return rows.filter((r) => isKind(r.kind)).map((r) => ({ id: r.id, name: r.name, kind: r.kind as ListKind, shared: r.shared, mine: r.ownerId === viewer, ownerName: r.ownerName, count: r._count.items, updatedAt: r.updatedAt }));
}

/** One list if this viewer may open it (theirs or shared), else null. */
export async function openList(id: string, viewer: string | null) {
  if (!/^[a-z0-9]{8,40}$/i.test(id)) return null;
  const l = await prisma.savedList.findUnique({ where: { id }, include: { items: { orderBy: { addedAt: "desc" }, take: MAX_ITEMS } } });
  if (!l || !isKind(l.kind) || !(l.shared || l.ownerId === viewer)) return null;
  return { ...l, kind: l.kind as ListKind, mine: l.ownerId === viewer };
}

/** Only ids that exist as records of this kind, so a list never fills with junk. */
export async function existingIds(kind: ListKind, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const pick = (rows: { id: string }[]) => { const ok = new Set(rows.map((r) => r.id)); return ids.filter((i) => ok.has(i)); };
  const sel = { id: true } as const, where = { id: { in: ids } };
  switch (kind) {
    case "order": return pick(await prisma.order.findMany({ where, select: sel }));
    case "customer": return pick(await prisma.customer.findMany({ where, select: sel }));
    case "product": return pick(await prisma.product.findMany({ where, select: sel }));
    case "ad": return pick(await prisma.adEntity.findMany({ where, select: sel }));
    case "visitor": return pick(await prisma.visitor.findMany({ where, select: sel }));
    case "session": return pick(await prisma.webSession.findMany({ where, select: sel }));
  }
}

// ------------------------------------------------------------------ the rows shown on a list page and in the download

export type ListRow = { id: string; href: string; title: string; cells: string[] };
export type ListTable = { head: string[]; rows: ListRow[] };

const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });
const when = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const num = (v: unknown) => (v == null ? 0 : Number(v));
const mins = (ms: number) => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`; };
const enc = encodeURIComponent;
const DEVICE: Record<string, string> = { mobile: "Phone", tablet: "Tablet", desktop: "Computer" };

/** The records on a list, in the order they were added (newest first), with a few columns that suit the kind. */
export async function listTable(kind: ListKind, ids: string[]): Promise<ListTable> {
  const order = new Map(ids.map((id, i) => [id, i]));
  const sorted = (rows: ListRow[]) => rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  if (!ids.length) return { head: [], rows: [] };
  switch (kind) {
    case "order": {
      const os = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, processedAt: true, channelName: true, netSales: true, paidAmount: true, refundedAmount: true, cancelledAt: true, customerOrderIndex: true } });
      return { head: ["Order", "Placed", "Sales channel", "Customer paid", "Refunded", "Customer's order no."], rows: sorted(os.map((o) => ({
        id: o.id, href: `/orders/${enc(o.id)}`, title: o.name,
        cells: [day.format(o.processedAt), o.channelName, o.cancelledAt ? "Cancelled" : usd.format(num(o.paidAmount ?? o.netSales)), num(o.refundedAmount) ? usd.format(num(o.refundedAmount)) : "–", String(o.customerOrderIndex)],
      }))) };
    }
    case "customer": {
      const cs = await prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, email: true, province: true, country: true } });
      const agg = await prisma.$queryRaw<{ cid: string; n: number; net: number; first: Date | null; last: Date | null }[]>`
        SELECT "customerId" AS cid, COUNT(*)::int AS n, COALESCE(SUM("netSales"),0)::float AS net, MIN("processedAt") AS first, MAX("processedAt") AS last
        FROM "Order" WHERE "customerId" IN (${Prisma.join(ids)}) AND NOT test AND "cancelledAt" IS NULL GROUP BY 1`;
      const a = new Map(agg.map((r) => [r.cid, r]));
      return { head: ["Customer", "Orders", "Net sales", "First order", "Last order", "Where"], rows: sorted(cs.map((c) => {
        const x = a.get(c.id);
        return { id: c.id, href: `/customers/${enc(c.id)}`, title: [c.firstName, c.lastName].filter(Boolean).join(" ") || c.email || `Customer ${c.id}`,
          cells: [String(x?.n ?? 0), usd.format(x?.net ?? 0), x?.first ? day.format(x.first) : "–", x?.last ? day.format(x.last) : "–", [c.province, c.country].filter(Boolean).join(", ") || "–"] };
      })) };
    }
    case "product": {
      const ps = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, productType: true, status: true, variants: { select: { sku: true, inventory: true } } } });
      return { head: ["Product", "Type", "SKUs", "In stock", "Status"], rows: sorted(ps.map((p) => ({
        id: p.id, href: `/products/${enc(p.id)}`, title: p.title,
        cells: [p.productType || "–", p.variants.map((v) => v.sku).filter(Boolean).slice(0, 3).join(", ") || "–", p.variants.some((v) => v.inventory != null) ? p.variants.reduce((s, v) => s + (v.inventory ?? 0), 0).toLocaleString() : "–", (p.status ?? "–").toLowerCase()],
      }))) };
    }
    case "ad": {
      const as = await prisma.adEntity.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, platform: true, level: true, status: true } });
      const PLAT: Record<string, string> = { meta: "Meta", google: "Google", tiktok: "TikTok" };
      const LEVEL: Record<string, string> = { campaign: "Campaign", adset: "Ad set", ad: "Ad" };
      return { head: ["Name", "Platform", "Level", "Status"], rows: sorted(as.map((x) => ({
        id: x.id, href: `/ads/${enc(x.id)}`, title: x.name,
        cells: [PLAT[x.platform] ?? x.platform, LEVEL[x.level] ?? x.level, (x.status ?? "–").toLowerCase()],
      }))) };
    }
    case "visitor": {
      const agg = await prisma.$queryRaw<{ vid: string; first: Date; last: Date; visits: number; ms: number; bought: number }[]>`
        SELECT v.id AS vid, v."firstSeen" AS first, v."lastSeen" AS last, COUNT(s.id)::int AS visits, COALESCE(SUM(s."engagedMs"),0)::float AS ms, COUNT(s."orderId")::int AS bought
        FROM "Visitor" v LEFT JOIN "WebSession" s ON s."visitorId" = v.id WHERE v.id IN (${Prisma.join(ids)}) GROUP BY v.id`;
      return { head: ["Visitor", "First seen", "Last seen", "Visits", "Time on site", "Orders"], rows: sorted(agg.map((v) => ({
        id: v.vid, href: `/site/visitors/${enc(v.vid)}`, title: visitorName(v.vid),
        cells: [day.format(v.first), day.format(v.last), String(v.visits), mins(v.ms), String(v.bought)],
      }))) };
    }
    case "session": {
      const [ss, googleSearch, camps] = await Promise.all([
        prisma.webSession.findMany({ where: { id: { in: ids } }, select: { id: true, visitorId: true, startedAt: true, engagedMs: true, pageviews: true, device: true, rageClicks: true, orderId: true, revenue: true, exitPath: true, channel: true } }),
        visitSearches(ids),
        visitCampaigns(ids),
      ]);
      return { head: ["Recording", "Visitor", "Came from", "Pages", "Active time", "Device", "What happened", "Last page"], rows: sorted(ss.map((s) => ({
        id: s.id, href: `/site/sessions/${enc(s.id)}`, title: when.format(s.startedAt),
        cells: [visitorName(s.visitorId), [channelLabel(s.channel), campaignShort(camps.get(s.id)), searchShort(googleSearch.get(s.id))].filter(Boolean).join(" · "), String(s.pageviews), mins(s.engagedMs), DEVICE[s.device ?? ""] ?? "–", s.orderId ? `Bought ${usd.format(num(s.revenue))}` : s.rageClicks ? `${s.rageClicks} rage clicks` : "No order", s.exitPath ?? "–"],
      }))) };
    }
  }
}

/** The list as a spreadsheet (CSV), one row per record, with a link back to each record. */
export function toCsv(t: ListTable, origin: string): string {
  const q = (v: string) => (/[",\n\r]/.test(v) || /^[=+\-@]/.test(v) ? `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"` : v);
  const lines = [[...t.head, "Link"].map(q).join(",")];
  for (const r of t.rows) lines.push([r.title, ...r.cells, `${origin}${r.href}`].map(q).join(","));
  return lines.join("\r\n") + "\r\n";
}

// ------------------------------------------------------------------ this list vs everyone else

export type CompareFmt = "money" | "pct" | "num" | "int" | "duration" | "ratio";
export type CompareRow = { label: string; info: string; list: number | null; all: number | null; fmt: CompareFmt; better?: "up" | "down" };
export type Compare = { rows: CompareRow[]; everyone: string; counted: number; /** False when the dates at the top do not change these numbers (customers are all-time). */ dated?: boolean };

type Agg = Record<string, number | null>;
const one = async (q: Prisma.Sql): Promise<Agg> => { const [r] = await prisma.$queryRaw<Agg[]>(q); const o: Agg = {}; for (const [k, v] of Object.entries(r ?? {})) o[k] = v == null ? null : Number(v); return o; };

/**
 * Four numbers that describe the list, each beside the same number for everyone else of that kind.
 * "Everyone" is every record of the kind in the dates picked at the top (all customers, for customers), so the comparison
 * answers "is this group different?". Products and ads count only sales and spend inside those dates, for both sides.
 */
export async function listCompare(kind: ListKind, ids: string[], range: Range): Promise<Compare> {
  const { gte, lt } = utcBounds(range);
  const idSql = ids.length ? Prisma.join(ids) : Prisma.sql`NULL`;
  switch (kind) {
    case "order": {
      const agg = (w: Prisma.Sql) => one(Prisma.sql`SELECT COUNT(*)::int AS n, AVG("netSales")::float AS aov,
        AVG(CASE WHEN COALESCE("refundedAmount",0) > 0 THEN 1 ELSE 0 END)::float AS refunded,
        AVG(CASE WHEN "customerOrderIndex" > 1 THEN 1 ELSE 0 END)::float AS repeat,
        AVG(CASE WHEN cardinality("discountCodes") > 0 THEN 1 ELSE 0 END)::float AS discount
        FROM "Order" WHERE NOT test AND "cancelledAt" IS NULL AND ${w}`);
      const [l, a] = await Promise.all([agg(Prisma.sql`id IN (${idSql})`), agg(Prisma.sql`"processedAt" >= ${gte} AND "processedAt" < ${lt}`)]);
      return { everyone: "all orders placed in these dates", counted: l.n ?? 0, rows: [
        { label: "Average order", info: "Net sales per order: product sales after discounts and returns, before shipping and tax.", list: l.aov, all: a.aov, fmt: "money", better: "up" },
        { label: "Repeat customer orders", info: "Share of orders placed by someone who had ordered before.", list: l.repeat, all: a.repeat, fmt: "pct", better: "up" },
        { label: "Used a discount code", info: "Share of orders with at least one discount code.", list: l.discount, all: a.discount, fmt: "pct" },
        { label: "Refunded", info: "Share of orders with any money refunded.", list: l.refunded, all: a.refunded, fmt: "pct", better: "down" },
      ] };
    }
    case "customer": {
      const agg = (w: Prisma.Sql) => one(Prisma.sql`WITH c AS (
          SELECT "customerId" AS id, COUNT(*) AS n, SUM("netSales") AS net, MAX("processedAt") AS last
          FROM "Order" WHERE NOT test AND "cancelledAt" IS NULL AND "customerId" IS NOT NULL AND ${w} GROUP BY 1)
        SELECT COUNT(*)::int AS n, AVG(net)::float AS net, AVG(n)::float AS orders,
          AVG(CASE WHEN n > 1 THEN 1 ELSE 0 END)::float AS repeat, AVG(EXTRACT(EPOCH FROM (now() - last)) / 86400)::float AS since FROM c`);
      const [l, a] = await Promise.all([agg(Prisma.sql`"customerId" IN (${idSql})`), agg(Prisma.sql`TRUE`)]);
      return { everyone: "all customers who ever ordered, all time", dated: false, counted: l.n ?? 0, rows: [
        { label: "Spent each, all time", info: "Net sales per customer across all their orders.", list: l.net, all: a.net, fmt: "money", better: "up" },
        { label: "Orders each", info: "Orders per customer, all time, not counting cancelled or test orders.", list: l.orders, all: a.orders, fmt: "num", better: "up" },
        { label: "Ordered more than once", info: "Share of customers with two or more orders.", list: l.repeat, all: a.repeat, fmt: "pct", better: "up" },
        { label: "Days since last order", info: "Average days since each customer's latest order.", list: l.since, all: a.since, fmt: "int", better: "down" },
      ] };
    }
    case "product": {
      const agg = (w: Prisma.Sql) => one(Prisma.sql`WITH p AS (
          SELECT l."productId" AS id, SUM(l.price * l.quantity - l.discount) AS sales, SUM(l.quantity) AS units, COUNT(DISTINCT l."orderId") AS orders
          FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
          WHERE NOT o.test AND o."cancelledAt" IS NULL AND o."processedAt" >= ${gte} AND o."processedAt" < ${lt} AND l."productId" IS NOT NULL AND ${w} GROUP BY 1)
        SELECT COUNT(*)::int AS n, COALESCE(SUM(sales),0)::float AS total, AVG(sales)::float AS sales, AVG(units)::float AS units,
          (SUM(sales) / NULLIF(SUM(units),0))::float AS price FROM p`);
      const [l, a] = await Promise.all([agg(Prisma.sql`l."productId" IN (${idSql})`), agg(Prisma.sql`TRUE`)]);
      return { everyone: "every product that sold in these dates", counted: ids.length, rows: [
        { label: "Share of all product sales", info: "This list's product sales in these dates, as a share of all product sales.", list: a.total ? (l.total ?? 0) / a.total : null, all: null, fmt: "pct" },
        { label: "Sales each", info: "Product sales (price times units, less line discounts) per product in these dates.", list: l.sales, all: a.sales, fmt: "money", better: "up" },
        { label: "Units each", info: "Units sold per product in these dates.", list: l.units, all: a.units, fmt: "num", better: "up" },
        { label: "Average price paid", info: "Sales divided by units: what a unit actually sold for after line discounts.", list: l.price, all: a.price, fmt: "money" },
      ] };
    }
    case "ad": {
      const ents = ids.length ? await prisma.adEntity.findMany({ where: { id: { in: ids } }, select: { platform: true, level: true, externalId: true } }) : [];
      const match = ents.length ? Prisma.join(ents.map((e) => {
        const col = e.level === "campaign" ? Prisma.sql`"campaignId"` : e.level === "adset" ? Prisma.sql`"adsetId"` : Prisma.sql`"adId"`;
        return Prisma.sql`(platform = ${e.platform} AND ${col} = ${e.externalId})`;
      }), " OR ") : Prisma.sql`FALSE`;
      const agg = (w: Prisma.Sql) => one(Prisma.sql`SELECT COALESCE(SUM(spend),0)::float AS spend, COALESCE(SUM("platValue"),0)::float AS value,
          COALESCE(SUM(impressions),0)::float AS imp, COALESCE(SUM(clicks),0)::float AS clicks
        FROM "AdStatDaily" WHERE date >= ${range.from}::date AND date <= ${range.to}::date AND (${w})`);
      const [l, a] = await Promise.all([agg(match), agg(Prisma.sql`TRUE`)]);
      const r = (x: number | null, y: number | null) => (x != null && y ? x / y : null);
      return { everyone: "all ads in these dates", counted: ents.length, rows: [
        { label: "Share of ad spend", info: "This list's spend in these dates as a share of all ad spend.", list: r(l.spend, a.spend), all: null, fmt: "pct" },
        { label: "Return on ad spend (as the platforms report it)", info: "Purchase value the ad platforms report for themselves, divided by spend.", list: r(l.value, l.spend), all: r(a.value, a.spend), fmt: "ratio", better: "up" },
        { label: "Click rate", info: "Link clicks divided by impressions.", list: r(l.clicks, l.imp), all: r(a.clicks, a.imp), fmt: "pct", better: "up" },
        { label: "Cost per click", info: "Spend divided by link clicks.", list: r(l.spend, l.clicks), all: r(a.spend, a.clicks), fmt: "money", better: "down" },
      ] };
    }
    case "session": {
      const agg = (w: Prisma.Sql) => one(Prisma.sql`SELECT COUNT(*)::int AS n,
          AVG(CASE WHEN s."orderId" IS NOT NULL THEN 1 ELSE 0 END)::float AS bought,
          AVG(CASE WHEN s."rageClicks" > 0 THEN 1 ELSE 0 END)::float AS rage,
          AVG(s."engagedMs")::float / 1000 AS secs,
          AVG(CASE WHEN s.device IN ('mobile','tablet') THEN 1 ELSE 0 END)::float AS phone
        FROM "WebSession" s WHERE ${w}`);
      const [l, a] = await Promise.all([agg(Prisma.sql`s.id IN (${idSql})`), agg(Prisma.sql`${HUMAN} AND s."startedAt" >= ${gte} AND s."startedAt" < ${lt}`)]);
      return { everyone: "all visits in these dates", counted: l.n ?? 0, rows: [
        { label: "Bought", info: "Share of visits that ended in an order.", list: l.bought, all: a.bought, fmt: "pct", better: "up" },
        { label: "Rage clicks", info: "Share of visits where someone clicked the same spot again and again.", list: l.rage, all: a.rage, fmt: "pct", better: "down" },
        { label: "Active time", info: "Average time the page was in front of the visitor and they were using it.", list: l.secs, all: a.secs, fmt: "duration" },
        { label: "On a phone or tablet", info: "Share of visits from a phone or tablet.", list: l.phone, all: a.phone, fmt: "pct" },
      ] };
    }
    case "visitor": {
      const agg = (w: Prisma.Sql) => one(Prisma.sql`WITH v AS (
          SELECT s."visitorId" AS id, COUNT(*) AS visits, SUM(s."engagedMs") AS ms, MAX(CASE WHEN s."orderId" IS NOT NULL THEN 1 ELSE 0 END) AS bought,
            MAX(CASE WHEN s.device IN ('mobile','tablet') THEN 1 ELSE 0 END) AS phone
          FROM "WebSession" s WHERE ${w} GROUP BY 1)
        SELECT COUNT(*)::int AS n, AVG(bought)::float AS bought, AVG(visits)::float AS visits, AVG(ms)::float / 1000 AS secs, AVG(phone)::float AS phone FROM v`);
      const [l, a] = await Promise.all([agg(Prisma.sql`s."visitorId" IN (${idSql})`), agg(Prisma.sql`${HUMAN} AND s."startedAt" >= ${gte} AND s."startedAt" < ${lt}`)]);
      return { everyone: "all visitors in these dates (their visits in these dates)", counted: l.n ?? 0, rows: [
        { label: "Bought", info: "Share of visitors with at least one visit that ended in an order.", list: l.bought, all: a.bought, fmt: "pct", better: "up" },
        { label: "Visits each", info: "Visits per visitor.", list: l.visits, all: a.visits, fmt: "num" },
        { label: "Active time each", info: "Total active time per visitor, across their visits.", list: l.secs, all: a.secs, fmt: "duration" },
        { label: "Used a phone or tablet", info: "Share of visitors with at least one visit from a phone or tablet.", list: l.phone, all: a.phone, fmt: "pct" },
      ] };
    }
  }
}
