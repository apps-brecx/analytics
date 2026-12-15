// Lifetime value by source: what new customers are worth 90 days, 180 days and a year after their first
// order, grouped by where they came from (first visit's source, campaign, first product, sales channel,
// discount code). One query per channel selection, cached for a few minutes, grouped in memory.
//
// Definitions (shown on the page as well):
//  - A customer's first order is their earliest order that was not cancelled and not a test, on any
//    sales channel. They count only if that order is on one of the selected sales channels.
//  - Value at N days = net sales (after discounts and returns, before shipping and tax) of all their
//    orders on the selected channels placed within N days of the first order, the first order included.
//  - Profit = net sales + shipping charged - product cost - shipping labels - payment fees (Order fields,
//    the same formula as the customer and order pages). Ad spend and overheads are not in it.
//  - Only customers whose first order is at least N days old count towards the N-day figures.
//  - Where they first came from: the earliest visit we know of before the first order. That is our own
//    tracking's earliest visit on any of their browsers or devices (the browsers on their orders, plus every
//    browser joined to the same shopper) when it is more than 30 minutes older than Shopify's record of
//    their first visit, or when Shopify kept no visit time; otherwise Shopify's record. Our tracking started
//    on Dec 9 2026, so its share grows as customers who first visited after that reach the N-day mark.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { cached, timedQuery } from "./timed";
import { channelLabel, classifyLanding, platformOf, MARKETING_CHANNELS, type Classified, type MarketingChannel } from "./channels";
import type { ShopifyVisit } from "./integrations/shopify";

const DAY = 86_400_000;
export const LTV_WINDOWS = [90, 180, 365] as const;
export type LtvWindow = (typeof LTV_WINDOWS)[number];

export const LTV_DIMS = {
  source: "Where their first visit came from",
  campaign: "Ad or email campaign",
  product: "First product bought",
  sales: "Sales channel of first order",
  code: "Discount code on first order",
} as const;
export type LtvDim = keyof typeof LTV_DIMS;

export const LTV_COHORTS = { "12m": "First order in the last 12 months", "24m": "In the last 24 months", all: "Since the first order on record" } as const;
export type LtvCohort = keyof typeof LTV_COHORTS;

export type CustRow = {
  cid: string; fid: string; ft: Date; fch: string; fchn: string;
  ls: string | null; rs: string | null; fv: ShopifyVisit | null; codes: string[];
  /** Our tracking's earliest visit before the first order, on any of the customer's browsers. */
  px: PixelFirst | null;
  fnet: number; n90: number; n180: number; n365: number; p90: number; p180: number; p365: number;
  c90: number; c180: number; c365: number; uncosted: boolean; pid: string | null; ptitle: string | null;
};

export type PixelFirst = { at: Date; channel: string; campaign: string | null };

const num = (v: unknown) => (v == null ? 0 : Number(v));

/** Every customer whose first order is in the selected sales channels and at least 90 days old. */
export function ltvCustomers(channels: string[]): Promise<CustRow[]> {
  const key = `ltv:${[...channels].sort().join(",")}`;
  return cached(key, 15 * 60_000, async () => {
    if (!channels.length) return [];
    const rows = await timedQuery<Record<string, unknown>>(Prisma.sql`
      WITH f AS (
        SELECT DISTINCT ON (o."customerId") o."customerId" cid, o.id fid, o."processedAt" ft, o."channelKey" fch, o."channelName" fchn,
               o."landingSite" ls, o."referringSite" rs, o.visits->'first' fv, o."discountCodes" codes, o."netSales" fnet
          FROM "Order" o WHERE o."customerId" IS NOT NULL AND o."cancelledAt" IS NULL AND NOT o.test
         ORDER BY o."customerId", o."processedAt", o.id
      ), c AS (SELECT * FROM f WHERE fch IN (${Prisma.join(channels)}) AND ft < now() - interval '90 days'),
      v AS (
        SELECT c.cid,
               SUM(o."netSales") FILTER (WHERE o."processedAt" < c.ft + interval '90 days') n90,
               SUM(o."netSales") FILTER (WHERE o."processedAt" < c.ft + interval '180 days') n180,
               SUM(o."netSales") FILTER (WHERE o."processedAt" < c.ft + interval '365 days') n365,
               SUM(o."netSales" + o."shippingCharged" - COALESCE(o.cogs, 0) - COALESCE(o."shippingCost", 0) - COALESCE(o."paymentFees", 0) - COALESCE(o."channelFees", 0)) FILTER (WHERE o."processedAt" < c.ft + interval '90 days') p90,
               SUM(o."netSales" + o."shippingCharged" - COALESCE(o.cogs, 0) - COALESCE(o."shippingCost", 0) - COALESCE(o."paymentFees", 0) - COALESCE(o."channelFees", 0)) FILTER (WHERE o."processedAt" < c.ft + interval '180 days') p180,
               SUM(o."netSales" + o."shippingCharged" - COALESCE(o.cogs, 0) - COALESCE(o."shippingCost", 0) - COALESCE(o."paymentFees", 0) - COALESCE(o."channelFees", 0)) FILTER (WHERE o."processedAt" < c.ft + interval '365 days') p365,
               COUNT(*) FILTER (WHERE o."processedAt" < c.ft + interval '90 days') c90,
               COUNT(*) FILTER (WHERE o."processedAt" < c.ft + interval '180 days') c180,
               COUNT(*) FILTER (WHERE o."processedAt" < c.ft + interval '365 days') c365,
               bool_or(o.cogs IS NULL OR o."uncostedLines" > 0) uncosted
          FROM c JOIN "Order" o ON o."customerId" = c.cid AND o."cancelledAt" IS NULL AND NOT o.test AND o."channelKey" IN (${Prisma.join(channels)})
                                AND o."processedAt" < c.ft + interval '365 days'
         GROUP BY c.cid
      ), pv AS (
        -- Browsers our tracking tied to the customer's orders, and every browser joined to the same shopper.
        SELECT DISTINCT c.fid, c.ft, o."visitorId" vid
          FROM c JOIN "Order" o ON o."customerId" = c.cid AND o."visitorId" IS NOT NULL
      ), pb AS (
        SELECT fid, ft, vid FROM pv
        UNION
        SELECT pv.fid, pv.ft, v.id FROM pv JOIN "Visitor" v0 ON v0.id = pv.vid JOIN "Visitor" v ON v."personId" = v0."personId"
         WHERE v0."personId" IS NOT NULL
      ), px AS (
        SELECT DISTINCT ON (pb.fid) pb.fid, t.ts pts, t.channel pch, t."campaignId" pcamp
          FROM pb JOIN "Touchpoint" t ON t."personKey" = pb.vid AND t.ts <= pb.ft
         ORDER BY pb.fid, t.ts, t.id
      ), fp AS (
        SELECT DISTINCT ON (l."orderId") l."orderId" fid, l."productId" pid, l.title
          FROM "OrderLine" l JOIN c ON c.fid = l."orderId" WHERE l.price > 0
         ORDER BY l."orderId", (l.price * l.quantity - l.discount) DESC, l.id
      )
      SELECT c.cid, c.fid, c.ft, c.fch, c.fchn, c.ls, c.rs, c.fv, c.codes, c.fnet::float8 fnet,
             v.n90::float8 n90, v.n180::float8 n180, v.n365::float8 n365, v.p90::float8 p90, v.p180::float8 p180, v.p365::float8 p365,
             v.c90::int c90, v.c180::int c180, v.c365::int c365, v.uncosted, fp.pid, fp.title ptitle,
             px.pts, px.pch, px.pcamp
        FROM c JOIN v USING (cid) LEFT JOIN fp ON fp.fid = c.fid LEFT JOIN px ON px.fid = c.fid`, 30_000);
    return rows.map((r) => ({
      cid: String(r.cid), fid: String(r.fid), ft: r.ft as Date, fch: String(r.fch), fchn: String(r.fchn),
      ls: (r.ls as string | null) ?? null, rs: (r.rs as string | null) ?? null, fv: (r.fv as ShopifyVisit | null) ?? null, codes: (r.codes as string[]) ?? [],
      fnet: num(r.fnet), n90: num(r.n90), n180: num(r.n180), n365: num(r.n365), p90: num(r.p90), p180: num(r.p180), p365: num(r.p365),
      c90: num(r.c90), c180: num(r.c180), c365: num(r.c365), uncosted: Boolean(r.uncosted), pid: (r.pid as string | null) ?? null, ptitle: (r.ptitle as string | null) ?? null,
      px: r.pts && r.pch ? { at: new Date(r.pts as Date), channel: String(r.pch), campaign: (r.pcamp as string | null) ?? null } : null,
    }));
  });
}

export type FirstSource = Pick<Classified, "channel" | "campaign" | "campaignId"> & {
  /** tracking = our own tracking's earliest visit; shopify = Shopify's record of the visit (or the order's landing page). */
  from: "tracking" | "shopify";
};

const EARLIER = 30 * 60_000;

/**
 * Where a customer's first visit came from. Shopify's record of the visit before the first order (with its UTM
 * tags), or the order's landing page and referrer, unless our own tracking saw them earlier: its earliest visit
 * on any of their browsers wins when it is more than 30 minutes older than Shopify's first visit, or when Shopify
 * kept no visit time. Within 30 minutes it is the same visit, and Shopify's record (which always has the landing
 * page) is kept, the same rule the attribution models use.
 */
export function firstSource(r: Pick<CustRow, "fv" | "ls" | "rs" | "fch" | "fchn"> & { px?: PixelFirst | null }): FirstSource | null {
  const abs = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://syruvia.com${u.startsWith("/") ? "" : "/"}${u}`);
  let url: string | null = null, ref: string | null = null, at: number | null = null;
  if (r.fv && (r.fv.url || r.fv.ref || r.fv.utm)) {
    try {
      const u = new URL(abs(r.fv.url || "/"));
      for (const [k, x] of Object.entries(r.fv.utm ?? {})) u.searchParams.set(`utm_${k}`, x);
      url = u.toString();
    } catch { url = null; }
    ref = r.fv.ref;
    const t = Date.parse(r.fv.at);
    at = Number.isFinite(t) ? t : null;
  } else if (r.ls || r.rs) { url = abs(r.ls || "/"); ref = r.rs; }
  const px = r.px;
  if (px && (!url || at == null || px.at.getTime() < at - EARLIER)) {
    const camp = px.campaign || null;
    return { channel: px.channel as MarketingChannel, campaign: camp, campaignId: camp && /^\d{6,}$/.test(camp) ? camp : null, from: "tracking" };
  }
  if (!url) return null;
  const c = classifyLanding({ url, referrer: ref });
  return { channel: c.channel, campaign: c.campaign, campaignId: c.campaignId, from: "shopify" };
}

export type LtvGroup = {
  key: string; label: string; sub: string | null; href: string | null;
  customers: number; firstNet: number; value: number; profit: number; repeaters: number; orders: number; uncosted: number;
  cac: { spend: number; customers: number; from: Date } | null;
};

const SMALL = 10;

/** Group mature customers (first order at least `win` days old, and inside the cohort period) by one dimension. */
export async function ltvBySource(channels: string[], dim: LtvDim, win: LtvWindow, cohort: LtvCohort) {
  const rows = await ltvCustomers(channels);
  const now = Date.now();
  const end = new Date(now - win * DAY);
  const start = cohort === "all" ? new Date(0) : new Date(now - (cohort === "12m" ? 365 : 730) * DAY - win * DAY);
  const mature = rows.filter((r) => r.ft < end && r.ft >= start);
  const tooNew = rows.filter((r) => r.ft >= end).length; // never more than 90-day-old customers here; the page states the window

  // Names for campaign and product keys.
  const classified = new Map<string, ReturnType<typeof firstSource>>();
  for (const r of mature) classified.set(r.cid, firstSource(r));
  const fromTracking = [...classified.values()].filter((c) => c?.from === "tracking").length;
  const campaignIds = new Set<string>();
  if (dim === "campaign") for (const c of classified.values()) { const p = c && platformOf(c.channel); if (c?.campaignId && p) campaignIds.add(`${p}:campaign:${c.campaignId}`); }
  const ents = campaignIds.size ? await prisma.adEntity.findMany({ where: { id: { in: [...campaignIds] } }, select: { id: true, name: true } }) : [];
  const entName = new Map(ents.map((e) => [e.id, e.name]));
  const pids = dim === "product" ? [...new Set(mature.map((r) => r.pid).filter(Boolean) as string[])] : [];
  const prods = pids.length ? await prisma.product.findMany({ where: { id: { in: pids } }, select: { id: true, title: true, handle: true } }) : [];
  const prod = new Map(prods.map((p) => [p.id, p]));

  const keyOf = (r: CustRow): { key: string; label: string; sub: string | null; href: string | null } => {
    const c = classified.get(r.cid) ?? null;
    switch (dim) {
      case "source":
        if (c) return { key: c.channel, label: channelLabel(c.channel), sub: null, href: null };
        return r.fch === "online_store" ? { key: "unknown", label: "No visit on record", sub: "Shopify kept no landing page for the order", href: null }
          : { key: `sales:${r.fch}`, label: `Bought on ${r.fchn}`, sub: "Sales channel with no website visit", href: null };
      case "campaign": {
        if (!c) return { key: "none", label: "No campaign", sub: "No website visit on record", href: null };
        const p = platformOf(c.channel);
        if (c.campaignId && p) { const id = `${p}:campaign:${c.campaignId}`; return { key: id, label: entName.get(id) ?? (c.campaign && c.campaign !== c.campaignId ? c.campaign : `Campaign ${c.campaignId}`), sub: channelLabel(c.channel), href: entName.has(id) ? `/ads/${encodeURIComponent(id)}` : null }; }
        if (c.campaign) return { key: `utm:${c.channel}:${c.campaign.toLowerCase()}`, label: c.campaign, sub: channelLabel(c.channel), href: null };
        return { key: "none", label: "No campaign", sub: "The visit carried no campaign tag", href: null };
      }
      case "product": {
        if (!r.pid && !r.ptitle) return { key: "none", label: "No paid product", sub: null, href: null };
        const p = r.pid ? prod.get(r.pid) : null;
        return { key: r.pid ?? `t:${r.ptitle}`, label: p?.title ?? r.ptitle ?? "Product", sub: p?.handle ?? null, href: r.pid ? `/products/${r.pid}` : null };
      }
      case "sales": return { key: r.fch, label: r.fchn, sub: null, href: null };
      case "code": { const code = r.codes[0]; return code ? { key: code.toLowerCase(), label: code.toUpperCase(), sub: r.codes.length > 1 ? "first of several codes" : null, href: null } : { key: "none", label: "No discount code", sub: null, href: null }; }
    }
  };

  const nv = (r: CustRow) => (win === 90 ? r.n90 : win === 180 ? r.n180 : r.n365);
  const pv = (r: CustRow) => (win === 90 ? r.p90 : win === 180 ? r.p180 : r.p365);
  const cv = (r: CustRow) => (win === 90 ? r.c90 : win === 180 ? r.c180 : r.c365);
  const groups = new Map<string, LtvGroup & { fts: Date[] }>();
  const total: LtvGroup = { key: "all", label: "All new customers", sub: null, href: null, customers: 0, firstNet: 0, value: 0, profit: 0, repeaters: 0, orders: 0, uncosted: 0, cac: null };
  for (const r of mature) {
    const k = keyOf(r);
    const g = groups.get(k.key) ?? { ...k, customers: 0, firstNet: 0, value: 0, profit: 0, repeaters: 0, orders: 0, uncosted: 0, cac: null, fts: [] };
    for (const x of [g, total]) {
      x.customers++; x.firstNet += r.fnet; x.value += nv(r); x.profit += pv(r); x.orders += cv(r);
      if (cv(r) > 1) x.repeaters++;
      if (r.uncosted) x.uncosted++;
    }
    g.fts.push(r.ft);
    groups.set(k.key, g);
  }

  // Ad spend per new customer, for paid sources: spend and customers over the same days, from the first day with spend data.
  if (dim === "source") {
    const paid = [...groups.values()].filter((g) => (MARKETING_CHANNELS as Record<string, { paid: boolean }>)[g.key]?.paid && platformOf(g.key));
    if (paid.length) {
      const spend = await timedQuery<{ platform: string; first: Date; spend: number }>(Prisma.sql`
        SELECT platform, MIN(date) first, SUM(spend) FILTER (WHERE date >= ${start} AND date < ${end})::float8 spend FROM "AdStatDaily" GROUP BY 1`, 10_000);
      for (const g of paid) {
        const s = spend.find((x) => x.platform === platformOf(g.key));
        if (!s) continue;
        const from = new Date(Math.max(start.getTime(), new Date(s.first).getTime()));
        const [inSpan] = await timedQuery<{ spend: number }>(Prisma.sql`
          SELECT COALESCE(SUM(spend), 0)::float8 spend FROM "AdStatDaily" WHERE platform = ${s.platform} AND date >= ${from} AND date < ${end}`, 10_000);
        const customers = g.fts.filter((t) => t >= from).length;
        if (customers) g.cac = { spend: num(inSpan?.spend), customers, from };
      }
    }
  }

  const all = [...groups.values()].sort((a, b) => b.customers - a.customers);
  const big = all.filter((g) => g.customers >= SMALL || g.key === "none" || g.key === "unknown");
  const small = all.filter((g) => !big.includes(g));
  if (small.length) {
    const o: LtvGroup = { key: "other", label: `${small.length} smaller groups`, sub: `each under ${SMALL} customers`, href: null, customers: 0, firstNet: 0, value: 0, profit: 0, repeaters: 0, orders: 0, uncosted: 0, cac: null };
    for (const g of small) { o.customers += g.customers; o.firstNet += g.firstNet; o.value += g.value; o.profit += g.profit; o.repeaters += g.repeaters; o.orders += g.orders; o.uncosted += g.uncosted; }
    big.push({ ...o, fts: [] });
  }
  const strip = (g: LtvGroup & { fts: Date[] }): LtvGroup => { const { fts, ...rest } = g; void fts; return rest; };
  const firsts = mature.map((r) => r.ft.getTime());
  // Web first orders read only from the landing page and referrer (Shopify's visit record with its ad tags not loaded yet).
  const web = mature.filter((r) => r.ls || r.rs || r.fv || r.px);
  const noTags = web.filter((r) => !r.fv && !r.px).length;
  return {
    groups: big.map(strip), total, tooNew, start: firsts.length ? new Date(Math.min(...firsts)) : null, end,
    loaded: rows.length, web: web.length, noTags, fromTracking,
  };
}

/** One customer's row, for spot checks against Shopify. */
export async function ltvCustomer(channels: string[], cid: string) {
  return (await ltvCustomers(channels)).find((r) => r.cid === cid) ?? null;
}
