// Queries behind the Attribution page: credited revenue next to spend and the
// platforms' own claims, at channel, campaign, ad set or ad level.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { utcBounds, type Range } from "./tz";
import { status } from "./connect/status";
import type { ProviderId } from "./connect/providers";
import { ALL_MODELS } from "./attribution";
import { channelCredits } from "./marketing";
import { CHANNEL_PAGES } from "./marketing-links";

export type Level = "channel" | "campaign" | "adset" | "ad";
export const LEVELS: Level[] = ["channel", "campaign", "adset", "ad"];
const COL: Record<Exclude<Level, "channel">, "campaignId" | "adsetId" | "adId"> = { campaign: "campaignId", adset: "adsetId", ad: "adId" };

export type AttrRow = {
  key: string; name: string; channel: string; platform: string | null; status?: string | null; thumbnail?: string | null;
  spend: number; impressions: number; clicks: number; platPurchases: number; platValue: number;
  orders: number; newOrders: number; revenue: number; newRevenue: number; profit: number;
  claimPartial?: string; // set when the platform's own number covers only part of this channel (see PARTIAL_CLAIM)
};

const n = (v: unknown) => (v == null ? 0 : Number(v));
const PLATFORM_CHANNEL: Record<string, string> = { meta: "meta_paid", google: "google_paid", tiktok: "tiktok_paid" };
export const channelPlatform = (ch: string) => Object.entries(PLATFORM_CHANNEL).find(([, c]) => c === ch)?.[0] ?? null;

/**
 * Email is only partly Klaviyo's while Shopify Email is also sending (it was the main sender until the
 * move to Klaviyo in late Dec 2026). Whether it sent in a range is read from its synced daily cost, so
 * once Shopify Email stops, Klaviyo's number is compared in full again with no change needed.
 */
export async function shopifyEmailActive(range: Range): Promise<boolean> {
  const n = await prisma.manualSpend.count({ where: { channel: "email", label: "Shopify Email", date: { gte: new Date(range.from), lte: new Date(range.to) } } });
  return n > 0;
}

/**
 * Channels where the platform's own number covers only part of what we credit to the channel.
 * Klaviyo reports only emails and texts sent from Klaviyo, but most of the store's email sales come
 * from Shopify Email, which reports nothing to us. Setting Klaviyo's number against all email sales
 * made Email look like it under-claims ($12.94 vs $8,218, "0.00x"), so these channels get no
 * over-claim ratio and stay out of the "Platforms claim" headline.
 */
export const PARTIAL_CLAIM: Record<string, string> = {
  email: "Klaviyo's own number only counts emails sent from Klaviyo. Shopify Email also sent emails in these dates and doesn't report its own sales to us, so Klaviyo's number can't be compared with all the email sales we credit.",
};

function chFilter(channels: string[]) {
  return channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
}

export async function attributionTable(opts: { range: Range; channels: string[]; model: string; window: number; level: Level; channel?: string | null }): Promise<AttrRow[]> {
  const { range, channels, model, window, level } = opts;
  const b = utcBounds(range);
  const dateWhere = { gte: new Date(range.from), lte: new Date(range.to) };

  if (level === "channel") {
    const credit = await prisma.$queryRaw<{ channel: string; orders: unknown; newOrders: unknown; revenue: unknown; newRevenue: unknown; profit: unknown }[]>`
      SELECT c.channel, SUM(c.weight) orders, COALESCE(SUM(c.weight) FILTER (WHERE c."isNewCustomer"),0) "newOrders",
             SUM(c.revenue) revenue, COALESCE(SUM(c.revenue) FILTER (WHERE c."isNewCustomer"),0) "newRevenue", COALESCE(SUM(c.profit),0) profit
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = ${model} AND c.window = ${window} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${chFilter(channels)}
       GROUP BY 1`;
    const ads = await prisma.adStatDaily.groupBy({ by: ["platform"], where: { date: dateWhere }, _sum: { spend: true, impressions: true, clicks: true, platPurchases: true, platValue: true } });
    const manual = await prisma.manualSpend.groupBy({ by: ["channel"], where: { date: dateWhere }, _sum: { amount: true } });
    const email = await prisma.emailStatDaily.groupBy({ by: ["channel"], where: { date: dateWhere }, _sum: { platRevenue: true, platOrders: true, clicks: true } });
    const rows = new Map<string, AttrRow>();
    const get = (ch: string) => {
      if (!rows.has(ch)) rows.set(ch, { key: ch, name: ch, channel: ch, platform: channelPlatform(ch), spend: 0, impressions: 0, clicks: 0, platPurchases: 0, platValue: 0, orders: 0, newOrders: 0, revenue: 0, newRevenue: 0, profit: 0 });
      return rows.get(ch)!;
    };
    for (const c of credit) Object.assign(get(c.channel), { orders: n(c.orders), newOrders: n(c.newOrders), revenue: n(c.revenue), newRevenue: n(c.newRevenue), profit: n(c.profit) });
    for (const a of ads) {
      // Impact rows are affiliate commissions: spend of the Affiliates channel.
      const r = get(a.platform === "impact" ? "affiliate" : PLATFORM_CHANNEL[a.platform] ?? `${a.platform}_paid`);
      r.spend += n(a._sum.spend); r.impressions += n(a._sum.impressions); r.clicks += n(a._sum.clicks); r.platPurchases += n(a._sum.platPurchases); r.platValue += n(a._sum.platValue);
    }
    for (const m of manual) get(m.channel).spend += n(m._sum.amount);
    const partEmail = await shopifyEmailActive(range);
    for (const e of email) { const r = get(e.channel); r.platValue += n(e._sum.platRevenue); r.platPurchases += n(e._sum.platOrders); r.clicks += n(e._sum.clicks); if (partEmail && e.channel === "email") r.claimPartial = PARTIAL_CLAIM.email; }
    return [...rows.values()].sort((a, b) => b.revenue - a.revenue || b.spend - a.spend);
  }

  // Campaign / ad set / ad: one ad platform at a time.
  const platform = opts.channel ? channelPlatform(opts.channel) : null;
  if (!platform) return [];
  const col = COL[level];
  // Credit is tied to campaigns / ad sets / ads exactly as the channel pages do it (channelCredits):
  // the stored click ids, plus what the visit's link and Google's click report say. The stored
  // credit alone has no Google ad group or ad at all, which made every Google ad show 0 orders.
  const page = CHANNEL_PAGES.find((p) => p.channel === opts.channel);
  const { credits } = page ? await channelCredits(page, { range, channels, model, window }) : { credits: [] };
  const ads = await prisma.adStatDaily.groupBy({
    by: [col as "campaignId"], where: { platform, date: dateWhere },
    _sum: { spend: true, impressions: true, clicks: true, platPurchases: true, platValue: true },
  });
  const ents = await prisma.adEntity.findMany({ where: { platform, level } });
  const ent = new Map(ents.map((e) => [e.externalId, e]));
  const rows = new Map<string, AttrRow>();
  const get = (id: string | null) => {
    const k = id ?? "(unknown)";
    if (!rows.has(k)) {
      const e = id ? ent.get(id) : undefined;
      rows.set(k, { key: k, name: e?.name ?? (id ? `${level} ${id}` : "Not tagged with an id"), channel: opts.channel!, platform, status: e?.status, thumbnail: e?.thumbnail, spend: 0, impressions: 0, clicks: 0, platPurchases: 0, platValue: 0, orders: 0, newOrders: 0, revenue: 0, newRevenue: 0, profit: 0 });
    }
    return rows.get(k)!;
  };
  for (const c of credits) {
    const r = get(c[col]);
    r.orders += c.weight; r.revenue += c.revenue; r.profit += c.profit;
    if (c.isNew) { r.newOrders += c.weight; r.newRevenue += c.revenue; }
  }
  for (const a of ads) {
    const id = (a as unknown as Record<string, string | null>)[col];
    const r = get(id);
    r.spend += n(a._sum.spend); r.impressions += n(a._sum.impressions); r.clicks += n(a._sum.clicks); r.platPurchases += n(a._sum.platPurchases); r.platValue += n(a._sum.platValue);
  }
  return [...rows.values()].sort((a, b) => b.spend - a.spend || b.revenue - a.revenue);
}

/**
 * Models still being worked out for these dates: a model that has credited fewer orders than
 * the most complete model (a new model before its first full run, for example). Its column
 * would show $0 or a part, so the page shows "pending" instead.
 */
export async function pendingModels(range: Range, channels: string[], window: number): Promise<string[]> {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<{ model: string; orders: bigint }[]>`
    SELECT c.model, COUNT(DISTINCT c."orderId") orders
      FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
     WHERE c.window = ${window} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${chFilter(channels)}
     GROUP BY 1`;
  const n = new Map(rows.map((r) => [r.model, Number(r.orders)]));
  const most = Math.max(0, ...n.values());
  return most ? ALL_MODELS.filter((m) => (n.get(m) ?? 0) < most) : [];
}

/** Revenue credited to each channel under every model, for the comparison grid. */
export async function modelComparison(range: Range, channels: string[], window: number) {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<{ channel: string; model: string; revenue: unknown; orders: unknown }[]>`
    SELECT c.channel, c.model, SUM(c.revenue) revenue, SUM(c.weight) orders
      FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
     WHERE c.window = ${window} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${chFilter(channels)}
     GROUP BY 1, 2`;
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) (out[r.channel] ??= {})[r.model] = n(r.revenue);
  return out;
}

// ------------------------------------------------ what the platforms report

/** Marketing channels whose platform sends us its own sales claim, and the connection that feeds it. */
export const REPORTING_CHANNELS: Record<string, { provider: ProviderId; name: string }> = {
  meta_paid: { provider: "meta", name: "Meta" },
  google_paid: { provider: "google", name: "Google Ads" },
  tiktok_paid: { provider: "tiktok", name: "TikTok" },
  email: { provider: "klaviyo", name: "Klaviyo" },
  sms: { provider: "klaviyo", name: "Klaviyo" },
};

/** loadedFrom is set only when the platform's numbers start after the range does (history still loading). */
export type PlatformClaim = { value: number; purchases: number; viewValue: number | null; loadedFrom?: string; partial?: string };

/**
 * Sales each platform itself claims in the range, by marketing channel.
 * A channel is only present when the platform sent rows for these dates, so
 * "reported $0" and "reported nothing at all" stay different things.
 */
export async function platformClaims(range: Range): Promise<Record<string, PlatformClaim>> {
  const dateWhere = { gte: new Date(range.from), lte: new Date(range.to) };
  const [ads, email] = await Promise.all([
    prisma.adStatDaily.groupBy({ by: ["platform"], where: { date: dateWhere }, _sum: { platValue: true, platPurchases: true, platValueView: true }, _count: { platValueView: true } }),
    prisma.emailStatDaily.groupBy({ by: ["channel"], where: { date: dateWhere }, _sum: { platRevenue: true, platOrders: true } }),
  ]);
  const out: Record<string, PlatformClaim> = {};
  for (const a of ads) {
    const ch = PLATFORM_CHANNEL[a.platform];
    if (!ch) continue;
    out[ch] = { value: n(a._sum.platValue), purchases: n(a._sum.platPurchases), viewValue: a._count.platValueView ? n(a._sum.platValueView) : null };
    // Until a platform's history has loaded, its numbers start on the day it was connected:
    // say so, rather than show a few days of the platform next to the whole range of ours.
    const loaded = await prisma.setting.findUnique({ where: { key: `ads_backfilled_${a.platform}` }, select: { key: true } });
    if (!loaded) {
      const first = await prisma.adStatDaily.findFirst({ where: { platform: a.platform }, orderBy: { date: "asc" }, select: { date: true } });
      const from = first?.date.toISOString().slice(0, 10);
      if (from && from > range.from) out[ch].loadedFrom = from;
    }
  }
  const partEmail = email.length ? await shopifyEmailActive(range) : false;
  for (const e of email) if (REPORTING_CHANNELS[e.channel]) out[e.channel] = { value: n(e._sum.platRevenue), purchases: n(e._sum.platOrders), viewValue: null, partial: partEmail && e.channel === "email" ? PARTIAL_CLAIM.email : undefined };
  return out;
}

export type ClaimCell =
  | { kind: "value"; value: number; purchases: number; viewValue: number | null; platform: string; loadedFrom?: string; partial?: string }
  | { kind: "missing"; state: ConnState; platform: string }  // the platform should report, but sent nothing for these dates
  | { kind: "none" };                                         // nobody reports on this channel (direct, organic...)
export type ConnState = "connected" | "problem" | "off";

/** What the "Platform reports" cell shows for one channel. Never a made-up zero. */
export function claimCell(channel: string, claims: Record<string, PlatformClaim>, conn: Partial<Record<ProviderId, ConnState>>): ClaimCell {
  const rep = REPORTING_CHANNELS[channel];
  if (!rep) return { kind: "none" };
  const c = claims[channel];
  if (c) return { kind: "value", ...c, platform: rep.name };
  return { kind: "missing", state: conn[rep.provider] ?? "off", platform: rep.name };
}

/** Connection state of the platforms behind these channels (only asked for when a claim is missing). */
export async function connectionStates(channels: string[]): Promise<Partial<Record<ProviderId, ConnState>>> {
  const ids = [...new Set(channels.map((c) => REPORTING_CHANNELS[c]?.provider).filter((p): p is ProviderId => Boolean(p)))];
  const out: Partial<Record<ProviderId, ConnState>> = {};
  await Promise.all(ids.map(async (id) => {
    try { const s = (await status(id)).state; out[id] = s === "connected" ? "connected" : s === "problem" ? "problem" : "off"; }
    catch { out[id] = "off"; }
  }));
  return out;
}

/** Days from first touch to order, bucketed, for "how long people take to buy". */
export async function timeToConvert(range: Range, channels: string[]) {
  const b = utcBounds(range);
  return prisma.$queryRaw<{ bucket: string; orders: bigint }[]>`
    WITH o AS (
      SELECT o.id, o."processedAt", COALESCE(v."personId", o."visitorId") pk FROM "Order" o LEFT JOIN "Visitor" v ON v.id = o."visitorId"
       WHERE o."visitorId" IS NOT NULL AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${chFilter(channels)}
    ), f AS (
      SELECT o.id, EXTRACT(EPOCH FROM (o."processedAt" - MIN(t.ts))) / 86400 d
        FROM o JOIN "Touchpoint" t ON t."personKey" = o.pk AND t.ts <= o."processedAt"
       GROUP BY o.id, o."processedAt"
    )
    SELECT CASE WHEN d < 1 THEN '0 Same day' WHEN d < 2 THEN '1 1 day' WHEN d < 4 THEN '2 2-3 days' WHEN d < 8 THEN '3 4-7 days'
                WHEN d < 15 THEN '4 8-14 days' WHEN d < 31 THEN '5 15-30 days' ELSE '6 Over 30 days' END bucket, COUNT(*) orders
      FROM f GROUP BY 1 ORDER BY 1`;
}

/** For orders with a survey answer: what customers say vs what clicks and House credit. */
export async function surveyComparison(range: Range, channels: string[], window: number) {
  const b = utcBounds(range);
  const answers = await prisma.$queryRaw<{ answer: string; n: bigint }[]>`
    SELECT s.answer, COUNT(*) n FROM "SurveyResponse" s JOIN "Order" o ON o.id = s."orderId"
     WHERE o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${chFilter(channels)} GROUP BY 1 ORDER BY 2 DESC`;
  const credits = await prisma.$queryRaw<{ model: string; channel: string; w: unknown }[]>`
    SELECT c.model, c.channel, SUM(c.weight) w FROM "AttributionCredit" c JOIN "SurveyResponse" s ON s."orderId" = c."orderId" JOIN "Order" o ON o.id = c."orderId"
     WHERE c.model IN ('last_click','house') AND c.window = ${window} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${chFilter(channels)}
     GROUP BY 1, 2`;
  const [{ total }] = await prisma.$queryRaw<{ total: bigint }[]>`
    SELECT COUNT(*) total FROM "Order" o WHERE o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL AND o."sourceName" = 'web' ${chFilter(channels)}`;
  return { answers: answers.map((a) => ({ answer: a.answer, n: Number(a.n) })), credits: credits.map((c) => ({ model: c.model, channel: c.channel, w: n(c.w) })), webOrders: Number(total) };
}
