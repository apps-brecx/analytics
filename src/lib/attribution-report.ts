// Queries behind the Attribution page: credited revenue next to spend and the
// platforms' own claims, at channel, campaign, ad set or ad level.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { utcBounds, type Range } from "./tz";

export type Level = "channel" | "campaign" | "adset" | "ad";
export const LEVELS: Level[] = ["channel", "campaign", "adset", "ad"];
const COL: Record<Exclude<Level, "channel">, string> = { campaign: "campaignId", adset: "adsetId", ad: "adId" };

export type AttrRow = {
  key: string; name: string; channel: string; platform: string | null; status?: string | null; thumbnail?: string | null;
  spend: number; impressions: number; clicks: number; platPurchases: number; platValue: number;
  orders: number; newOrders: number; revenue: number; newRevenue: number; profit: number;
};

const n = (v: unknown) => (v == null ? 0 : Number(v));
const PLATFORM_CHANNEL: Record<string, string> = { meta: "meta_paid", google: "google_paid", tiktok: "tiktok_paid" };
export const channelPlatform = (ch: string) => Object.entries(PLATFORM_CHANNEL).find(([, c]) => c === ch)?.[0] ?? null;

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
      const r = get(PLATFORM_CHANNEL[a.platform] ?? `${a.platform}_paid`);
      r.spend += n(a._sum.spend); r.impressions += n(a._sum.impressions); r.clicks += n(a._sum.clicks); r.platPurchases += n(a._sum.platPurchases); r.platValue += n(a._sum.platValue);
    }
    for (const m of manual) get(m.channel).spend += n(m._sum.amount);
    for (const e of email) { const r = get(e.channel); r.platValue += n(e._sum.platRevenue); r.platPurchases += n(e._sum.platOrders); r.clicks += n(e._sum.clicks); }
    return [...rows.values()].sort((a, b) => b.revenue - a.revenue || b.spend - a.spend);
  }

  // Campaign / ad set / ad: one ad platform at a time.
  const platform = opts.channel ? channelPlatform(opts.channel) : null;
  if (!platform) return [];
  const col = COL[level];
  const credit = await prisma.$queryRaw<{ id: string | null; orders: unknown; newOrders: unknown; revenue: unknown; newRevenue: unknown; profit: unknown }[]>`
    SELECT c.${Prisma.raw(`"${col}"`)} id, SUM(c.weight) orders, COALESCE(SUM(c.weight) FILTER (WHERE c."isNewCustomer"),0) "newOrders",
           SUM(c.revenue) revenue, COALESCE(SUM(c.revenue) FILTER (WHERE c."isNewCustomer"),0) "newRevenue", COALESCE(SUM(c.profit),0) profit
      FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
     WHERE c.model = ${model} AND c.window = ${window} AND c.channel = ${opts.channel} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${chFilter(channels)}
     GROUP BY 1`;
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
  for (const c of credit) Object.assign(get(c.id), { orders: n(c.orders), newOrders: n(c.newOrders), revenue: n(c.revenue), newRevenue: n(c.newRevenue), profit: n(c.profit) });
  for (const a of ads) {
    const id = (a as unknown as Record<string, string | null>)[col];
    const r = get(id);
    r.spend += n(a._sum.spend); r.impressions += n(a._sum.impressions); r.clicks += n(a._sum.clicks); r.platPurchases += n(a._sum.platPurchases); r.platValue += n(a._sum.platValue);
  }
  return [...rows.values()].sort((a, b) => b.spend - a.spend || b.revenue - a.revenue);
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
