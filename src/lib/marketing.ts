// Queries behind the channel pages (/marketing/[slug]): spend, credited sales, the platform's own
// claim, campaigns / ad sets / ads, partners or senders, and every order credited to the channel
// with the visit that led to it.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { eachDay, utcBounds, type Range } from "./tz";
import { adPart, adWeight, dayCut, groupCut } from "./day-cut";
import { HUMAN, dayOf } from "./site/common";
import { classifyLanding } from "./channels";
import { impactPartnerByOrder, impactPartnerNames } from "./integrations/impact";
import { CHANNEL_PAGES, adIdsFromUrl, nameKey, sourceOf, type ChannelPage, type Source, type Visit } from "./marketing-links";
import type { ShopifyVisit, ShopifyVisits } from "./integrations/shopify";

const n = (v: unknown) => (v == null ? 0 : Number(v));
type Row = Record<string, unknown>;
type Opts = { range: Range; channels: string[]; model: string; window: number };
const DAY = 86_400_000;
/** Most credit rows one page reads; past this the tables say they are partial. */
export const ROW_CAP = 20_000;

const salesCh = (channels: string[]) => (channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`);
const chunks = <T,>(a: T[], k = 1000) => Array.from({ length: Math.ceil(a.length / k) }, (_, i) => a.slice(i * k, i * k + k));
export const ACTIVE = /^(active|enabled|enable)$/i;

// ---------------------------------------------------------------- totals + day series

export type Totals = {
  spend: number; impressions: number; clicks: number; platPurchases: number; platValue: number; platViewValue: number | null;
  orders: number; newOrders: number; revenue: number; newRevenue: number; profit: number; visits: number;
  emailRecipients: number; emailOpens: number; emailClicks: number; emailUnsubs: number; manualSpend: number;
};

export async function channelOverview(page: ChannelPage, o: Opts) {
  const b = utcBounds(o.range);
  const from = new Date(o.range.from), to = new Date(o.range.to);
  const cut = await dayCut(o.range);
  const w = adWeight(cut, "s");
  const [credit, ads, manual, email, visits] = await Promise.all([
    prisma.$queryRaw<Row[]>`
      SELECT ${dayOf(Prisma.sql`o."processedAt"`)} AS day, SUM(c.weight)::float8 orders, COALESCE(SUM(c.weight) FILTER (WHERE c."isNewCustomer"), 0)::float8 "newOrders",
             SUM(c.revenue)::float8 revenue, COALESCE(SUM(c.revenue) FILTER (WHERE c."isNewCustomer"), 0)::float8 "newRevenue", COALESCE(SUM(c.profit), 0)::float8 profit
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = ${o.model} AND c.window = ${o.window} AND c.channel = ${page.channel}
         AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${salesCh(o.channels)}
       GROUP BY 1`,
    (page.platform || page.kind === "affiliate") ? prisma.$queryRaw<Row[]>`
      SELECT to_char(s.date, 'YYYY-MM-DD') AS day, SUM(s.spend * ${w})::float8 spend, SUM(s.impressions * ${w})::float8 impressions, SUM(s.clicks * ${w})::float8 clicks,
             SUM(s."platPurchases" * ${w})::float8 purchases, SUM(s."platValue" * ${w})::float8 value, SUM(s."platValueView" * ${w})::float8 "viewValue", COUNT(s."platValueView")::int "viewRows"
        FROM "AdStatDaily" s WHERE s.platform = ${page.platform ?? "impact"} AND s.date >= ${from} AND s.date <= ${to} GROUP BY 1` : Promise.resolve([] as Row[]),
    groupCut(o.range, cut, (date) => prisma.manualSpend.groupBy({ by: ["date"], where: { channel: page.channel, date }, _sum: { amount: true } }), (x) => x.date.toISOString(), (_, c) => c.share),
    page.kind === "email" ? groupCut(o.range, cut, (date) => prisma.emailStatDaily.groupBy({ by: ["date", "source"], where: { channel: page.channel, date }, _sum: { platRevenue: true, platOrders: true, recipients: true, opens: true, clicks: true, unsubscribes: true } }), (x) => `${x.date.toISOString()}|${x.source}`, (_, c) => c.share) : Promise.resolve([]),
    prisma.$queryRaw<Row[]>`
      SELECT ${dayOf(Prisma.sql`s."startedAt"`)} AS day, COUNT(*)::int visits FROM "WebSession" s
       WHERE s.channel = ${page.channel} AND s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND ${HUMAN} GROUP BY 1`,
  ]);
  const byDay = <T extends Row>(rows: T[]) => new Map(rows.map((r) => [String(r.day), r]));
  const cd = byDay(credit), ad = byDay(ads), vd = byDay(visits);
  const md = new Map(manual.map((m) => [m.date.toISOString().slice(0, 10), n(m._sum.amount)]));
  const series = eachDay(o.range.from, o.range.to).map((d) => ({
    day: d, spend: n(ad.get(d)?.spend) + (md.get(d) ?? 0), revenue: n(cd.get(d)?.revenue), orders: n(cd.get(d)?.orders), visits: n(vd.get(d)?.visits),
  }));
  const sum = (rows: Row[], k: string) => rows.reduce((a, r) => a + n(r[k]), 0);
  const manualSpend = [...md.values()].reduce((a, x) => a + x, 0);
  const viewRows = sum(ads, "viewRows");
  const totals: Totals = {
    spend: sum(ads, "spend") + manualSpend, manualSpend, impressions: sum(ads, "impressions"), clicks: sum(ads, "clicks"),
    platPurchases: sum(ads, "purchases") + email.reduce((a, e) => a + n(e._sum.platOrders), 0),
    platValue: sum(ads, "value") + email.reduce((a, e) => a + n(e._sum.platRevenue), 0),
    platViewValue: viewRows ? sum(ads, "viewValue") : null,
    orders: sum(credit, "orders"), newOrders: sum(credit, "newOrders"), revenue: sum(credit, "revenue"), newRevenue: sum(credit, "newRevenue"), profit: sum(credit, "profit"),
    visits: sum(visits, "visits"), emailRecipients: email.reduce((a, e) => a + n(e._sum.recipients), 0), emailOpens: email.reduce((a, e) => a + n(e._sum.opens), 0),
    emailClicks: email.reduce((a, e) => a + n(e._sum.clicks), 0), emailUnsubs: email.reduce((a, e) => a + n(e._sum.unsubscribes), 0),
  };
  return { totals, series, platformReports: ads.length > 0 || email.some((e) => e.source === "klaviyo") };
}

/** Visits each marketing channel brought. */
export async function visitsByChannel(range: Range): Promise<Map<string, number>> {
  const b = utcBounds(range);
  const rows = await prisma.$queryRaw<Row[]>`SELECT s.channel, COUNT(*)::int visits FROM "WebSession" s WHERE s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND ${HUMAN} GROUP BY 1`;
  return new Map(rows.map((r) => [String(r.channel), n(r.visits)]));
}

/** Every channel at once, as the channel pages count it (the hourly check compares it with the Channels tab). */
export async function allChannels(o: Opts) {
  const b = utcBounds(o.range);
  const cut = await dayCut(o.range);
  const [credit, ads, manual, visits] = await Promise.all([
    prisma.$queryRaw<Row[]>`
      SELECT c.channel, SUM(c.weight)::float8 orders, COALESCE(SUM(c.weight) FILTER (WHERE c."isNewCustomer"), 0)::float8 "newOrders", SUM(c.revenue)::float8 revenue, COALESCE(SUM(c.profit), 0)::float8 profit
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = ${o.model} AND c.window = ${o.window} AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${salesCh(o.channels)}
       GROUP BY 1`,
    groupCut(o.range, cut, (date) => prisma.adStatDaily.groupBy({ by: ["platform"], where: { date }, _sum: { spend: true, platValue: true } }), (x) => x.platform, (x, c) => adPart(c, x.platform)),
    groupCut(o.range, cut, (date) => prisma.manualSpend.groupBy({ by: ["channel"], where: { date }, _sum: { amount: true } }), (x) => x.channel, (_, c) => c.share),
    visitsByChannel(o.range),
  ]);
  return CHANNEL_PAGES.map((p) => {
    const c = credit.find((r) => r.channel === p.channel), a = p.platform ? ads.find((r) => r.platform === p.platform) : p.kind === "affiliate" ? ads.find((r) => r.platform === "impact") : undefined;
    const m = manual.find((r) => r.channel === p.channel);
    return { page: p, orders: n(c?.orders), newOrders: n(c?.newOrders), revenue: n(c?.revenue), profit: n(c?.profit), spend: n(a?._sum.spend) + n(m?._sum.amount), platValue: n(a?._sum.platValue), visits: visits.get(p.channel) ?? 0 };
  }).filter((r) => r.orders || r.spend || r.visits);
}

// ---------------------------------------------------------------- credited orders + the visit behind each

export type CreditRow = {
  orderId: string; weight: number; revenue: number; profit: number; isNew: boolean;
  campaignId: string | null; adsetId: string | null; adId: string | null; // as resolved to the platform's ids where possible
  campaignText: string | null; // what the link said when it is not a known campaign (a name, say)
  source: Source;
};
export type OrderInfo = {
  id: string; name: string; processedAt: Date; customerId: string | null; customerName: string | null; isFirstOrder: boolean;
  net: number; codes: string[]; salesChannel: string; visit: Visit | null;
  /** Which of the customer's orders this is, and how many they have placed in all. */
  orderIndex: number | null; customerOrders: number | null;
  /** First known visit before the order (our tracking or Shopify's, whichever is earlier) and visits counted before buying. */
  firstVisitAt: Date | null; visitsBefore: number | null;
};

/** One Shopify visit as a Visit, with its UTM tags put back on the link. */
function shopifyVisit(v: ShopifyVisit): Visit | null {
  const at = Date.parse(v.at);
  if (!Number.isFinite(at)) return null;
  let u: URL;
  try { u = new URL(v.url || "https://syruvia.com/"); } catch { u = new URL("https://syruvia.com/"); }
  for (const [k, x] of Object.entries(v.utm ?? {})) u.searchParams.set(`utm_${k}`, x);
  const c = classifyLanding({ url: u.toString(), referrer: v.ref });
  return { at: new Date(at), url: u.toString(), ref: v.ref, source: c.source, medium: c.medium, campaign: c.campaign, content: c.content, term: c.term, from: "shopify" };
}

/**
 * The latest visit from this channel before each order, within the attribution window:
 * our pixel's visit (any browser of the same shopper) first, else Shopify's record of the visit.
 */
async function visitsFor(orders: { id: string; processedAt: Date; visitorId: string | null; visits: unknown; landingSite: string | null; referringSite: string | null }[], channel: string, window: number) {
  const out = new Map<string, Visit>();
  const withPixel = orders.filter((x) => x.visitorId);
  for (const part of chunks(withPixel, 800)) {
    const ids = part.map((x) => x.id);
    const rows = await prisma.$queryRaw<Row[]>`
      WITH o AS (
        SELECT o.id, o."processedAt" t, o."visitorId" vid, v."personId" pid FROM "Order" o LEFT JOIN "Visitor" v ON v.id = o."visitorId" WHERE o.id IN (${Prisma.join(ids)})
      ), vs AS (
        SELECT o.id, o.t, o.vid FROM o
        UNION SELECT o.id, o.t, x.id FROM o JOIN "Visitor" x ON x."personId" = o.pid WHERE o.pid IS NOT NULL
      )
      SELECT DISTINCT ON (vs.id) vs.id "orderId", s.id sid, s."startedAt", s.source, s.medium, s.campaign, s.content, s.term, s.referrer, s."landingPage"
        FROM vs JOIN "WebSession" s ON s."visitorId" = vs.vid
       WHERE s.channel = ${channel} AND s."startedAt" <= vs.t AND s."startedAt" >= vs.t - make_interval(days => ${window}::int)
       ORDER BY vs.id, s."startedAt" DESC`;
    const sids = rows.map((r) => String(r.sid));
    const urls = new Map<string, string>();
    for (const sp of chunks(sids, 1000)) {
      const ev = await prisma.$queryRaw<Row[]>`
        SELECT DISTINCT ON (e."sessionId") e."sessionId" sid, e.url FROM "Event" e
         WHERE e."sessionId" IN (${Prisma.join(sp)}) AND e.type = 'page_view' AND e.url IS NOT NULL ORDER BY e."sessionId", e.ts`;
      for (const e of ev) urls.set(String(e.sid), String(e.url));
    }
    for (const r of rows) {
      out.set(String(r.orderId), {
        at: r.startedAt as Date, url: urls.get(String(r.sid)) ?? (r.landingPage ? `https://syruvia.com${r.landingPage}` : null), ref: (r.referrer as string) ?? null,
        source: (r.source as string) ?? null, medium: (r.medium as string) ?? null, campaign: (r.campaign as string) ?? null, content: (r.content as string) ?? null, term: (r.term as string) ?? null,
        from: "pixel", sessionId: String(r.sid),
      });
    }
  }
  for (const x of orders) {
    if (out.has(x.id)) continue;
    const v = x.visits as ShopifyVisits | null;
    const cands = v ? [v.last, v.first].filter((y): y is ShopifyVisit => !!y).map(shopifyVisit) : [];
    if (!v && x.landingSite) {
      const url = x.landingSite.startsWith("http") ? x.landingSite : `https://syruvia.com${x.landingSite}`;
      const c = classifyLanding({ url, referrer: x.referringSite });
      cands.push({ at: x.processedAt, url, ref: x.referringSite, source: c.source, medium: c.medium, campaign: c.campaign, content: c.content, term: c.term, from: "shopify" });
    }
    const hit = cands.find((c) => c && c.at.getTime() <= x.processedAt.getTime() + 60_000 && x.processedAt.getTime() - c.at.getTime() <= window * DAY && classifyLanding({ url: c.url ?? "https://syruvia.com/", referrer: c.ref }).channel === channel);
    if (hit) out.set(x.id, hit);
  }
  return out;
}

/** Partner names: the ones Impact reports, overridden by names typed on the page (Impact's links carry only the number). */
export async function sourceNames(): Promise<Record<string, string>> {
  const [s, fromImpact] = await Promise.all([prisma.setting.findUnique({ where: { key: "source_names" } }), impactPartnerNames().catch(() => ({}))]);
  return { ...fromImpact, ...((s?.value ?? {}) as Record<string, string>) };
}

/**
 * Our own tracking's first visit and number of visits before each order (all of the shopper's browsers),
 * counted from their previous order, or from 90 days before when this is their first.
 */
async function pixelJourneys(orderIds: string[]) {
  const out = new Map<string, { first: Date; visits: number }>();
  for (const part of chunks(orderIds, 800)) {
    const rows = await prisma.$queryRaw<Row[]>`
      WITH o AS (
        SELECT o.id, o."processedAt" t, o."visitorId" vid, v."personId" pid,
               GREATEST(o."processedAt" - interval '90 days',
                        COALESCE((SELECT MAX(p."processedAt") FROM "Order" p WHERE p."customerId" = o."customerId" AND p."processedAt" < o."processedAt"), '-infinity')) since
          FROM "Order" o LEFT JOIN "Visitor" v ON v.id = o."visitorId" WHERE o.id IN (${Prisma.join(part)})
      ), vs AS (
        SELECT o.id, o.t, o.since, o.vid FROM o
        UNION SELECT o.id, o.t, o.since, x.id FROM o JOIN "Visitor" x ON x."personId" = o.pid WHERE o.pid IS NOT NULL
      )
      SELECT vs.id "orderId", MIN(s."startedAt") first, COUNT(DISTINCT s.id)::int visits
        FROM vs JOIN "WebSession" s ON s."visitorId" = vs.vid
       WHERE s."startedAt" <= vs.t AND s."startedAt" > vs.since AND ${HUMAN}
       GROUP BY vs.id`;
    for (const r of rows) out.set(String(r.orderId), { first: r.first as Date, visits: n(r.visits) });
  }
  return out;
}

/** The one ad with this name, narrowed by ad set or campaign when known; null when no single ad fits. */
function adByName(cands: { externalId: string; adsetId: string | null; campaignId: string | null }[], adsetId: string | null, campaignId: string | null): string | null {
  const pick = (xs: typeof cands) => (new Set(xs.map((x) => x.externalId)).size === 1 ? xs[0].externalId : null);
  if (adsetId) { const xs = cands.filter((x) => x.adsetId === adsetId); if (xs.length) return pick(xs); }
  // A known campaign with no ad of that name: don't borrow one from another campaign.
  if (campaignId) { const xs = cands.filter((x) => x.campaignId === campaignId); return xs.length ? pick(xs) : null; }
  return pick(cands);
}

/** Google's click report for these click ids: the ad group and ad each click came from. */
async function googleClicks(gclids: string[]) {
  const out = new Map<string, { adGroupId: string | null; adId: string | null }>();
  for (const part of chunks([...new Set(gclids)], 1000)) {
    const rows = await prisma.googleAdClick.findMany({ where: { gclid: { in: part } }, select: { gclid: true, adGroupId: true, adId: true } });
    for (const r of rows) out.set(r.gclid, { adGroupId: r.adGroupId, adId: r.adId });
  }
  return out;
}

/** Every credit for this channel in the dates, with its order and the visit that explains it. */
export async function channelCredits(page: ChannelPage, o: Opts) {
  const b = utcBounds(o.range);
  const raw = await prisma.$queryRaw<Row[]>`
    SELECT c."orderId", c."campaignId", c."adsetId", c."adId", SUM(c.weight)::float8 w, SUM(c.revenue)::float8 rev, COALESCE(SUM(c.profit), 0)::float8 profit, bool_or(c."isNewCustomer") "isNew"
      FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
     WHERE c.model = ${o.model} AND c.window = ${o.window} AND c.channel = ${page.channel}
       AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${salesCh(o.channels)}
     GROUP BY 1, 2, 3, 4 LIMIT ${ROW_CAP + 1}`;
  const capped = raw.length > ROW_CAP;
  const ids = [...new Set(raw.slice(0, ROW_CAP).map((r) => String(r.orderId)))];
  const ordersRaw: Row[] = [];
  for (const part of chunks(ids, 1000)) {
    ordersRaw.push(...await prisma.$queryRaw<Row[]>`
      SELECT o.id, o.name, o."processedAt", o."customerId", o."isFirstOrder", o."netSales"::float8 net, o."discountCodes", o."channelName", o."visitorId", o.visits, o."landingSite", o."referringSite",
             o."customerOrderIndex", cu."ordersCount", NULLIF(TRIM(CONCAT(cu."firstName", ' ', cu."lastName")), '') "customerName"
        FROM "Order" o LEFT JOIN "Customer" cu ON cu.id = o."customerId" WHERE o.id IN (${Prisma.join(part)})`);
  }
  // Direct visits have nothing to explain beyond the landing page, and there are many: skip the lookup.
  const visits = page.kind === "direct" ? new Map<string, Visit>() : await visitsFor(ordersRaw.map((r) => ({ id: String(r.id), processedAt: r.processedAt as Date, visitorId: (r.visitorId as string) ?? null, visits: r.visits, landingSite: (r.landingSite as string) ?? null, referringSite: (r.referringSite as string) ?? null })), page.channel, o.window);
  const journeys = await pixelJourneys(ordersRaw.filter((r) => r.visitorId).map((r) => String(r.id)));
  const orders = new Map<string, OrderInfo>(ordersRaw.map((r) => {
    const id = String(r.id);
    const sv = r.visits as ShopifyVisits | null, pj = journeys.get(id);
    const shopFirst = sv?.first?.at ? new Date(sv.first.at) : null;
    const firstVisitAt = [shopFirst, pj?.first ?? null].filter((d): d is Date => !!d && Number.isFinite(d.getTime()) && d <= (r.processedAt as Date)).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const counts = [sv?.n, pj?.visits].filter((x): x is number => typeof x === "number" && x > 0);
    const journey = { orderIndex: r.customerId ? n(r.customerOrderIndex) || null : null, customerOrders: r.customerId ? Math.max(n(r.ordersCount), n(r.customerOrderIndex)) || null : null, firstVisitAt, visitsBefore: counts.length ? Math.max(...counts) : null };
    const v = visits.get(id) ?? (page.kind === "direct" ? { at: r.processedAt as Date, url: r.landingSite ? (String(r.landingSite).startsWith("http") ? String(r.landingSite) : `https://syruvia.com${r.landingSite}`) : null, ref: null, source: null, medium: null, campaign: null, content: null, term: null, from: "shopify" as const } : null);
    return [id, { id, name: String(r.name), processedAt: r.processedAt as Date, customerId: (r.customerId as string) ?? null, customerName: (r.customerName as string) ?? null, isFirstOrder: Boolean(r.isFirstOrder), net: n(r.net), codes: (r.discountCodes as string[]) ?? [], salesChannel: String(r.channelName), visit: v, ...journey }];
  }));

  const names = await sourceNames();
  // Impact's own record of which partner it paid for an order beats guessing from the link.
  const impactBy = page.kind === "affiliate" ? await impactPartnerByOrder(ids).catch(() => new Map()) : new Map();
  const ents = page.platform ? await prisma.adEntity.findMany({ where: { platform: page.platform }, select: { id: true, externalId: true, level: true, name: true, status: true, campaignId: true, adsetId: true, thumbnail: true } }) : [];
  const byExt = new Map(ents.map((e) => [`${e.level}:${e.externalId}`, e]));
  const campByName = new Map<string, (typeof ents)[number]>();
  for (const e of ents) if (e.level === "campaign") { const k = nameKey(e.name); const had = campByName.get(k); if (!had || (ACTIVE.test(e.status ?? "") && !ACTIVE.test(had.status ?? ""))) campByName.set(k, e); }
  const adsByName = new Map<string, (typeof ents)[number][]>();
  for (const e of ents) if (e.level === "ad") { const k = nameKey(e.name); adsByName.set(k, [...(adsByName.get(k) ?? []), e]); }
  // Google: the ad group and ad behind each click id (gclid) our tracking saw, from Google's click report.
  const gclidOf = (url: string | null | undefined) => { try { return url ? new URL(url).searchParams.get("gclid") : null; } catch { return null; } };
  const clicks = page.platform === "google" ? await googleClicks([...orders.values()].map((o) => gclidOf(o.visit?.url)).filter((g): g is string => !!g)) : new Map<string, { adGroupId: string | null; adId: string | null }>();

  const credits: CreditRow[] = raw.slice(0, ROW_CAP).map((r) => {
    const orderId = String(r.orderId), info = orders.get(orderId);
    let campaignId: string | null = (r.campaignId as string) ?? null, adsetId: string | null = (r.adsetId as string) ?? null, adId: string | null = (r.adId as string) ?? null, campaignText: string | null = null;
    if (page.platform) {
      if (campaignId && !byExt.has(`campaign:${campaignId}`)) {
        const m = campByName.get(nameKey(campaignId));
        if (m) campaignId = m.externalId; else { campaignText = campaignId; campaignId = null; }
      }
      // The link often knows more than the stored click: Google's ad group and ad, Meta's ad.
      const fromUrl = adIdsFromUrl(page.platform, info?.visit?.url ?? null);
      if (!adsetId && fromUrl.adsetId && byExt.has(`adset:${fromUrl.adsetId}`)) adsetId = fromUrl.adsetId;
      if (!adId && fromUrl.adId) adId = fromUrl.adId;
      // Meta's link names the ad set (utm_term) and the ad (utm_content: its id, or its name in older links).
      if (page.platform === "meta" && info?.visit) {
        const term = info.visit.term?.trim(), content = info.visit.content?.trim();
        if (!adsetId && term && byExt.has(`adset:${term}`)) adsetId = term;
        if (!adId && content) adId = byExt.has(`ad:${content}`) ? content : adByName(adsByName.get(nameKey(content)) ?? [], adsetId, campaignId);
      }
      if (page.platform === "google") {
        const ck = clicks.get(gclidOf(info?.visit?.url) ?? "");
        if (ck && !adsetId && ck.adGroupId) adsetId = ck.adGroupId;
        if (ck && !adId && ck.adId) adId = ck.adId;
      }
      const ad = adId ? byExt.get(`ad:${adId}`) : undefined;
      if (!adsetId && ad?.adsetId) adsetId = ad.adsetId;
      const set = adsetId ? byExt.get(`adset:${adsetId}`) : undefined;
      if (!campaignId && !campaignText) campaignId = ad?.campaignId ?? set?.campaignId ?? null;
    }
    let source = sourceOf(page.channel, info?.visit ?? null, names);
    const paid = impactBy.get(orderId);
    if (paid && source.key.startsWith("impact:")) source = { key: `impact:${paid.partnerId}`, label: names[`impact:${paid.partnerId}`] ?? paid.partnerName ?? `Impact partner ${paid.partnerId}`, group: "Impact", note: source.note };
    return { orderId, weight: n(r.w), revenue: n(r.rev), profit: n(r.profit), isNew: Boolean(r.isNew), campaignId, adsetId, adId, campaignText, source };
  });
  return { credits, orders, ents, capped };
}

// ---------------------------------------------------------------- campaigns / ad sets / ads

export type AdLevel = "campaign" | "adset" | "ad";
const COL: Record<AdLevel, "campaignId" | "adsetId" | "adId"> = { campaign: "campaignId", adset: "adsetId", ad: "adId" };
export type AdRow = {
  key: string; id: string | null; name: string; status: string | null; thumbnail: string | null; parent: string | null; parentId: string | null; note?: string;
  spend: number; impressions: number; clicks: number; platPurchases: number; platValue: number;
  orders: number; newOrders: number; revenue: number; profit: number;
};

export async function adTable(page: ChannelPage, level: AdLevel, o: Opts, data: Awaited<ReturnType<typeof channelCredits>>, show: "ran" | "active") {
  if (!page.platform) return [];
  const col = COL[level];
  const stats = await prisma.adStatDaily.groupBy({
    by: [col], where: { platform: page.platform, date: { gte: new Date(o.range.from), lte: new Date(o.range.to) } },
    _sum: { spend: true, impressions: true, clicks: true, platPurchases: true, platValue: true },
  });
  const ent = new Map(data.ents.filter((e) => e.level === level).map((e) => [e.externalId, e]));
  const campName = new Map(data.ents.filter((e) => e.level === "campaign").map((e) => [e.externalId, e]));
  const rows = new Map<string, AdRow>();
  const get = (id: string | null, text?: string | null) => {
    const key = id ?? (text ? `text:${text}` : "(none)");
    if (!rows.has(key)) {
      const e = id ? ent.get(id) : undefined;
      const parentExt = e && level !== "campaign" ? e.campaignId : null;
      const p = parentExt ? campName.get(parentExt) : undefined;
      rows.set(key, {
        key, id: e?.id ?? null, status: e?.status ?? null, thumbnail: e?.thumbnail ?? null, parent: p?.name ?? null, parentId: p?.id ?? null,
        name: e?.name ?? (id ? `${level === "adset" ? "Ad set" : level === "ad" ? "Ad" : "Campaign"} ${id}` : text ? text.replace(/\+/g, " ") : level === "campaign" ? "Campaign not in the link" : `${level === "adset" ? "Ad set" : "Ad"} not in the link`),
        note: !e && text ? "Named in the link, but no campaign by this name in the ad account" : !id && !text ? "The ad link did not say which one, so the order can't be tied to it" : undefined,
        spend: 0, impressions: 0, clicks: 0, platPurchases: 0, platValue: 0, orders: 0, newOrders: 0, revenue: 0, profit: 0,
      });
    }
    return rows.get(key)!;
  };
  for (const s of stats) {
    const id = (s as unknown as Record<string, string | null>)[col];
    if (!id) continue;
    const r = get(id);
    r.spend += n(s._sum.spend); r.impressions += n(s._sum.impressions); r.clicks += n(s._sum.clicks); r.platPurchases += n(s._sum.platPurchases); r.platValue += n(s._sum.platValue);
  }
  for (const c of data.credits) {
    const r = get(c[col], level === "campaign" ? c.campaignText : null);
    r.orders += c.weight; r.revenue += c.revenue; r.profit += c.profit; if (c.isNew) r.newOrders += c.weight;
  }
  // Live = switched on, and (for an ad set or ad) its campaign is too. Meta's effective status already includes the parents.
  const live = (e: { status: string | null; campaignId: string | null }) => ACTIVE.test(e.status ?? "") && (level === "campaign" || !e.campaignId || !campName.get(e.campaignId)?.status || ACTIVE.test(campName.get(e.campaignId)!.status!));
  const liveKeys = new Set<string>();
  if (show === "active") for (const e of ent.values()) if (live(e)) { liveKeys.add(e.externalId); get(e.externalId); }
  const list = [...rows.values()];
  return (show === "active" ? list.filter((r) => liveKeys.has(r.key)) : list.filter((r) => r.spend > 0 || r.orders > 0))
    .sort((a, b) => b.spend - a.spend || b.revenue - a.revenue);
}

// ---------------------------------------------------------------- partners / senders / sites

export type SourceRow = { key: string; label: string; group?: string; note?: string; visits: number; seenOrders: number; medianDays: number | null; orders: number; newOrders: number; revenue: number; profit: number; codes: [string, number][] };

export async function sourceTable(page: ChannelPage, o: Opts, data: Awaited<ReturnType<typeof channelCredits>>): Promise<SourceRow[]> {
  const rows = new Map<string, SourceRow & { codeMap: Map<string, number>; days: number[] }>();
  const get = (s: Source) => {
    if (!rows.has(s.key)) rows.set(s.key, { key: s.key, label: s.label, group: s.group, note: s.note, visits: 0, seenOrders: 0, medianDays: null, days: [], orders: 0, newOrders: 0, revenue: 0, profit: 0, codes: [], codeMap: new Map() });
    return rows.get(s.key)!;
  };
  const counted = new Set<string>();
  for (const c of data.credits) {
    const r = get(c.source);
    r.orders += c.weight; r.revenue += c.revenue; r.profit += c.profit; if (c.isNew) r.newOrders += c.weight;
    // Orders whose visit our own tracking saw: the only ones comparable with the visits counted below.
    if (data.orders.get(c.orderId)?.visit?.from === "pixel") r.seenOrders += c.weight;
    if (!counted.has(c.orderId)) {
      counted.add(c.orderId);
      const info = data.orders.get(c.orderId);
      for (const code of info?.codes ?? []) r.codeMap.set(code.toUpperCase(), (r.codeMap.get(code.toUpperCase()) ?? 0) + 1);
      const d = info ? daysToOrder(info) : null;
      if (d != null) r.days.push(d);
    }
  }
  // Visits per source, from our pixel (not for direct: one row per landing page says little).
  if (page.kind !== "direct") {
    const b = utcBounds(o.range);
    const sess = await prisma.$queryRaw<Row[]>`
      SELECT s.id, s."startedAt", s.source, s.medium, s.campaign, s.content, s.term, s.referrer, s."landingPage" FROM "WebSession" s
       WHERE s.channel = ${page.channel} AND s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} AND ${HUMAN} LIMIT 30000`;
    // Impact's partner id is only on the link, so affiliate visits need their first page's address.
    const urls = new Map<string, string>();
    if (page.kind === "affiliate") for (const part of chunks(sess.map((s) => String(s.id)), 1000)) {
      const ev = await prisma.$queryRaw<Row[]>`SELECT DISTINCT ON (e."sessionId") e."sessionId" sid, e.url FROM "Event" e WHERE e."sessionId" IN (${Prisma.join(part)}) AND e.type = 'page_view' AND e.url IS NOT NULL ORDER BY e."sessionId", e.ts`;
      for (const e of ev) urls.set(String(e.sid), String(e.url));
    }
    const names = await sourceNames();
    for (const s of sess) {
      const v: Visit = { at: s.startedAt as Date, url: urls.get(String(s.id)) ?? (s.landingPage ? `https://syruvia.com${s.landingPage}` : null), ref: (s.referrer as string) ?? null, source: (s.source as string) ?? null, medium: (s.medium as string) ?? null, campaign: (s.campaign as string) ?? null, content: (s.content as string) ?? null, term: (s.term as string) ?? null, from: "pixel" };
      get(sourceOf(page.channel, v, names)).visits += 1;
    }
  }
  return [...rows.values()].map(({ codeMap, days, ...r }) => ({ ...r, medianDays: median(days), codes: [...codeMap].sort((a, b) => b[1] - a[1]).slice(0, 4) }))
    .sort((a, b) => b.revenue - a.revenue || b.visits - a.visits);
}

// ---------------------------------------------------------------- one row per order

export type OrderRow = OrderInfo & { weight: number; revenue: number; isNew: boolean; source: Source; campaignId: string | null; adsetId: string | null; adId: string | null; campaignText: string | null; touches: number };

/** Orders credited to the channel, newest first, optionally narrowed to one source key or one campaign / ad set / ad. */
export function orderRows(data: Awaited<ReturnType<typeof channelCredits>>, filter: { src?: string | null; level?: AdLevel | null; id?: string | null }) {
  const by = new Map<string, OrderRow>();
  for (const c of data.credits) {
    if (filter.src && c.source.key !== filter.src) continue;
    if (filter.level && filter.id !== undefined) {
      const v = c[COL[filter.level]] ?? (filter.level === "campaign" && c.campaignText ? `text:${c.campaignText}` : "(none)");
      if (v !== filter.id) continue;
    }
    const info = data.orders.get(c.orderId);
    if (!info) continue;
    const had = by.get(c.orderId);
    if (!had) { by.set(c.orderId, { ...info, weight: c.weight, revenue: c.revenue, isNew: c.isNew, source: c.source, campaignId: c.campaignId, adsetId: c.adsetId, adId: c.adId, campaignText: c.campaignText, touches: 1 }); continue; }
    // Several clicks from this channel before one order: keep the one with the most credit.
    const better = c.weight > had.weight;
    Object.assign(had, { weight: had.weight + c.weight, revenue: had.revenue + c.revenue, touches: had.touches + 1 }, better ? { campaignId: c.campaignId, adsetId: c.adsetId, adId: c.adId, campaignText: c.campaignText } : {});
  }
  return [...by.values()].sort((a, b) => +b.processedAt - +a.processedAt);
}


// ---------------------------------------------------------------- time to order

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const a = [...xs].sort((p, q) => p - q), m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Days from the first known visit to the order (0.25 = six hours). */
export function daysToOrder(o: OrderInfo): number | null {
  return o.firstVisitAt ? Math.max(0, (o.processedAt.getTime() - o.firstVisitAt.getTime()) / DAY) : null;
}

/** How long the channel's orders took, and how many visits came before them. One count per order. */
export function journeyStats(orders: OrderInfo[]) {
  const days = orders.map(daysToOrder).filter((d): d is number => d != null);
  const visits = orders.map((o) => o.visitsBefore).filter((v): v is number => v != null);
  return {
    orders: orders.length, known: days.length,
    medianDays: median(days), avgDays: mean(days), sameDay: days.length ? days.filter((d) => d < 1).length / days.length : null,
    medianVisits: median(visits), avgVisits: mean(visits), visitsKnown: visits.length,
    buckets: [["Same day", 0, 1], ["1–3 days", 1, 4], ["4–7 days", 4, 8], ["8–14 days", 8, 15], ["15–30 days", 15, 31], ["Over 30 days", 31, Infinity]].map(([label, lo, hi]) => ({ label: label as string, n: days.filter((d) => d >= (lo as number) && d < (hi as number)).length })),
  };
}
