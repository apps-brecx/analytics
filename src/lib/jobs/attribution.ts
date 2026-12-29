// Nightly attribution run: builds journeys, fits the Markov model, applies
// survey correction, and writes credits for every order x model x window.
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { ALL_MODELS, WINDOWS, creditsFor, houseFactors, markovWeights, type Path, type Touch } from "../attribution";
import { classifyLanding, touchPlatform } from "../channels";
import { fillOrderVisits, type ShopifyVisit, type ShopifyVisits } from "../integrations/shopify";
import { surveyChannel } from "../survey";
import { reclassifySessions } from "./reclassify";

const DAY = 86_400_000;

export async function runAttribution(opts: { days?: number } = {}) {
  const days = opts.days ?? 120;
  const since = new Date(Date.now() - days * DAY);
  const lookback = new Date(since.getTime() - 90 * DAY);
  // Shopify's visit record for orders stored before it was kept (one-time catch-up, then a no-op).
  const visitsFilled = await fillOrderVisits({ days, budgetMs: 8 * 60_000 }).catch((e) => { console.error("fillOrderVisits", e); return 0; });
  // Visits stored under older channel rules: re-read once with the current rules.
  const reclassified = await reclassifySessions({ budgetMs: 5 * 60_000 }).catch((e) => ({ error: String(e) }));

  const orders = await prisma.order.findMany({
    where: { processedAt: { gte: since }, test: false, cancelledAt: null },
    select: { id: true, processedAt: true, netSales: true, shippingCharged: true, cogs: true, shippingCost: true, paymentFees: true, channelFees: true, isFirstOrder: true, visitorId: true, customerId: true, emailHash: true, landingSite: true, referringSite: true, visits: true, discountCodes: true, channelKey: true },
  });

  // person keys: visitor -> person, so all devices of one person count together
  // Only visitors tied to a person are read. A visitor without one is its own key, and bots make
  // hundreds of thousands of those: reading them all ran the job out of memory on 2026-12-23.
  const visitors = await prisma.visitor.findMany({ where: { lastSeen: { gte: lookback }, personId: { not: null } }, select: { id: true, personId: true } });
  const personOf = new Map(visitors.map((v) => [v.id, v.personId!]));
  const keyFor = (o: (typeof orders)[number]) => (o.visitorId ? personOf.get(o.visitorId) ?? o.visitorId : `order:${o.id}`);

  await checkSenders(lookback);

  // touchpoints by person key (visitorId or personId)
  // A visit later scored a bot, or the team's own, keeps its touchpoint row, but is no journey: 57,000 of 78,000 rows
  // were bots on 2026-12-23, and each counted as a journey that didn't buy. A visit that bought always counts.
  const tps = await prisma.$queryRaw<{ ts: Date; visitorId: string | null; personKey: string; channel: string; platform: string | null; campaignId: string | null; adsetId: string | null; adId: string | null; isClick: boolean }[]>`
    SELECT t.ts, t."visitorId", t."personKey", t.channel, t.platform, t."campaignId", t."adsetId", t."adId", t."isClick"
      FROM "Touchpoint" t LEFT JOIN "WebSession" s ON s.id = t."sessionId"
     WHERE t.ts >= ${lookback} AND (s.id IS NULL OR NOT s."isBot" OR s."orderId" IS NOT NULL)`;
  const byKey = new Map<string, Touch[]>();
  for (const t of tps) {
    const k = t.visitorId ? personOf.get(t.visitorId) ?? t.visitorId : t.personKey;
    const list = byKey.get(k) ?? [];
    list.push({ ts: t.ts.getTime(), channel: t.channel, platform: t.platform, campaignId: t.campaignId, adsetId: t.adsetId, adId: t.adId, isClick: t.isClick });
    byKey.set(k, list);
  }
  // Shopify's own visit record fills what the pixel could not see: orders it never saw, and
  // first visits from before the pixel existed or on another device.
  for (const o of orders) {
    const k = keyFor(o);
    const have = byKey.get(k) ?? [];
    byKey.set(k, withShopifyVisits(o, have));
  }

  // Markov paths: every journey in the window, converted or not.
  const converted = new Set(orders.map(keyFor));
  const pathCounts = new Map<string, Path>();
  for (const [k, list] of byKey) {
    const seq = list.filter((t) => t.ts >= since.getTime() - 30 * DAY).sort((a, b) => a.ts - b.ts).map((t) => t.channel);
    if (!seq.length) continue;
    const conv = converted.has(k);
    const key = `${conv ? 1 : 0}|${seq.join(">")}`;
    const p = pathCounts.get(key) ?? { channels: seq, converted: conv, count: 0 };
    p.count = (p.count ?? 0) + 1;
    pathCounts.set(key, p);
  }
  const markov = markovWeights([...pathCounts.values()]);

  // survey correction inputs
  const survey = await prisma.surveyResponse.findMany({ where: { createdAt: { gte: since } }, select: { answer: true } });
  const surveyShare: Record<string, number> = {};
  for (const s of survey) { const c = surveyChannel(s.answer); if (c) surveyShare[c] = (surveyShare[c] ?? 0) + 1 / survey.length; }
  const clickShare: Record<string, number> = {};
  for (const o of orders) {
    const c = creditsFor("last_non_direct", byKey.get(keyFor(o)) ?? [], o.processedAt.getTime(), 30)[0];
    clickShare[c.channel] = (clickShare[c.channel] ?? 0) + 1 / orders.length;
  }
  const incremental = ((await prisma.setting.findUnique({ where: { key: "incrementality_factors" } }))?.value ?? {}) as Record<string, number>;
  const house = houseFactors({ markov, surveyShare, clickShare, surveyN: survey.length, incremental });
  await prisma.setting.upsert({ where: { key: "attribution_model" }, create: { key: "attribution_model", value: { markov, house, surveyShare, clickShare, surveyN: survey.length, paths: pathCounts.size, ranAt: new Date().toISOString() } }, update: { value: { markov, house, surveyShare, clickShare, surveyN: survey.length, paths: pathCounts.size, ranAt: new Date().toISOString() } } });

  // Write credits 50 orders at a time, each swap (delete old + insert new) in one transaction:
  // if the run dies part way (e.g. the database restarts), every order still has its old or new
  // credits and none is left with nothing. Small inserts also keep the database's memory low.
  for (let i = 0; i < orders.length; i += 50) {
    const part = orders.slice(i, i + 50);
    const buf: Prisma.AttributionCreditCreateManyInput[] = [];
    for (const o of part) {
      const touches = byKey.get(keyFor(o)) ?? [];
      const rev = Number(o.netSales);
      const profit = rev + Number(o.shippingCharged) - Number(o.cogs ?? 0) - Number(o.shippingCost ?? 0) - Number(o.paymentFees ?? 0) - Number(o.channelFees ?? 0);
      for (const model of ALL_MODELS) for (const window of WINDOWS) {
        for (const c of creditsFor(model, touches, o.processedAt.getTime(), window, { markov, house }, noTouchChannel(o.channelKey))) {
          buf.push({ orderId: o.id, model, window, channel: c.channel, platform: c.platform ?? null, campaignId: c.campaignId ?? null, adsetId: c.adsetId ?? null, adId: c.adId ?? null, weight: c.weight, revenue: Math.round(rev * c.weight * 100) / 100, profit: Math.round(profit * c.weight * 100) / 100, isNewCustomer: o.isFirstOrder });
        }
      }
    }
    await writeCredits(part.map((o) => o.id), buf);
  }
  await prisma.syncStatus.upsert({ where: { source: "attribution" }, create: { source: "attribution", ranAt: new Date(), rows: orders.length }, update: { ranAt: new Date(), ok: true, rows: orders.length, message: null } });
  return { orders: orders.length, paths: pathCounts.size, visitsFilled, reclassified, markov, house };
}

/**
 * Emails and texts marked as Klaviyo's that another tool sent lose the mark. A click that began the visit goes by the
 * visit's source; one in the middle of a visit (which may have begun on an ad) goes by the link on its own event. New touchpoints are stored right (touchPlatform), so this finds something only after a slip.
 */
async function checkSenders(since: Date) {
  await prisma.$executeRaw`
    UPDATE "Touchpoint" t SET platform = NULL FROM "WebSession" s
     WHERE s.id = t."sessionId" AND t.channel IN ('email', 'sms') AND t.platform = 'klaviyo' AND t.ts >= ${since}
       AND NOT COALESCE(CASE WHEN t.ts = s."startedAt" THEN s."clickIdType" = '_kx' OR s.source ~* 'klaviyo|klclick' END,
                        (SELECT e.url ~* '[?&](_kx=|utm_source=klaviyo)' FROM "Event" e WHERE e."sessionId" = t."sessionId" AND e.ts = t.ts AND e.url IS NOT NULL LIMIT 1),
                        s."clickIdType" = '_kx' OR s.source ~* 'klaviyo|klclick', false)`;
}

/**
 * Attribution for single orders the moment they land (or change), using the
 * model weights from the last full run. The full run still refits the model
 * and rewrites every order; this keeps new orders from waiting for it.
 */
export async function attributeOrders(ids: string[]) {
  if (!ids.length) return 0;
  const orders = await prisma.order.findMany({
    where: { id: { in: ids } },
    select: { id: true, processedAt: true, netSales: true, shippingCharged: true, cogs: true, shippingCost: true, paymentFees: true, channelFees: true, isFirstOrder: true, visitorId: true, landingSite: true, referringSite: true, visits: true, test: true, cancelledAt: true, channelKey: true },
  });
  const saved = ((await prisma.setting.findUnique({ where: { key: "attribution_model" } }))?.value ?? {}) as { markov?: Record<string, number>; house?: Record<string, number> };
  const weights = { markov: saved.markov ?? {}, house: saved.house ?? saved.markov ?? {} };
  let n = 0;
  for (const o of orders) {
    const rows: Prisma.AttributionCreditCreateManyInput[] = [];
    if (!o.test && !o.cancelledAt) {
      const touches = await touchesForOrder(o);
      const rev = Number(o.netSales);
      const profit = rev + Number(o.shippingCharged) - Number(o.cogs ?? 0) - Number(o.shippingCost ?? 0) - Number(o.paymentFees ?? 0) - Number(o.channelFees ?? 0);
      for (const model of ALL_MODELS) for (const window of WINDOWS) {
        for (const c of creditsFor(model, touches, o.processedAt.getTime(), window, weights, noTouchChannel(o.channelKey))) {
          rows.push({ orderId: o.id, model, window, channel: c.channel, platform: c.platform ?? null, campaignId: c.campaignId ?? null, adsetId: c.adsetId ?? null, adId: c.adId ?? null, weight: c.weight, revenue: Math.round(rev * c.weight * 100) / 100, profit: Math.round(profit * c.weight * 100) / 100, isNewCustomer: o.isFirstOrder });
        }
      }
    }
    await writeCredits([o.id], rows);
    n++;
  }
  if (n) await prisma.syncStatus.upsert({ where: { source: "attribution-live" }, create: { source: "attribution-live", ranAt: new Date(), rows: n }, update: { ranAt: new Date(), ok: true, rows: n, message: null } });
  return n;
}

type CreditRow = Prisma.AttributionCreditCreateManyInput;
// Weights are compared to 12 significant digits: the database hands a stored weight back a hair off in the last
// digit, which would otherwise make every order look changed. Money columns are compared exactly (to the cent).
const creditSig = (r: Pick<CreditRow, "model" | "window" | "channel" | "platform" | "campaignId" | "adsetId" | "adId" | "isNewCustomer"> & { weight: unknown; revenue: unknown; profit?: unknown }) =>
  [r.model, r.window, r.channel, r.platform ?? "", r.campaignId ?? "", r.adsetId ?? "", r.adId ?? "", Number(r.weight).toPrecision(12), Number(r.revenue), r.profit == null ? "null" : Number(r.profit), r.isNewCustomer ? 1 : 0].join("|");

/**
 * Replace these orders' credits with `rows` (delete + insert in one transaction, so an order always has its
 * old or its new credits). Orders whose credits come out exactly the same are left alone: the hourly run
 * re-works 30 days of orders and most don't change, and rewriting them all kept the database busy.
 */
export async function writeCredits(orderIds: string[], rows: CreditRow[]) {
  if (!orderIds.length) return 0;
  const have = await prisma.attributionCredit.findMany({
    where: { orderId: { in: orderIds } },
    select: { orderId: true, model: true, window: true, channel: true, platform: true, campaignId: true, adsetId: true, adId: true, weight: true, revenue: true, profit: true, isNewCustomer: true },
  });
  const sigs = (list: { orderId: string }[], f: (r: never) => string) => {
    const m = new Map<string, string[]>();
    for (const r of list) { const a = m.get(r.orderId) ?? []; a.push(f(r as never)); m.set(r.orderId, a); }
    for (const a of m.values()) a.sort();
    return m;
  };
  const before = sigs(have, creditSig), after = sigs(rows, creditSig);
  const changed = orderIds.filter((id) => (before.get(id) ?? []).join("\n") !== (after.get(id) ?? []).join("\n"));
  if (!changed.length) return 0;
  const keep = new Set(changed);
  const data = rows.filter((r) => keep.has(r.orderId));
  await prisma.$transaction([
    prisma.attributionCredit.deleteMany({ where: { orderId: { in: changed } } }),
    ...(data.length ? [prisma.attributionCredit.createMany({ data })] : []),
  ]);
  return changed.length;
}

/** One order's touchpoints: every visit by the same person (all their devices) in the 90 days before it. */
async function touchesForOrder(o: OrderVisitFields & { id: string; visitorId: string | null }): Promise<Touch[]> {
  let touches: Touch[] = [];
  if (o.visitorId) {
    const v = await prisma.visitor.findUnique({ where: { id: o.visitorId }, select: { personId: true } });
    const vids = v?.personId ? (await prisma.visitor.findMany({ where: { personId: v.personId }, select: { id: true } })).map((x) => x.id) : [];
    if (!vids.includes(o.visitorId)) vids.push(o.visitorId);
    const keys = v?.personId ? [...vids, v.personId] : vids;
    const tps = await prisma.touchpoint.findMany({ where: { ts: { gte: new Date(o.processedAt.getTime() - 90 * DAY), lte: o.processedAt }, personKey: { in: keys } } });
    touches = tps.map((t) => ({ ts: t.ts.getTime(), channel: t.channel, platform: t.platform, campaignId: t.campaignId, adsetId: t.adsetId, adId: t.adId, isClick: t.isClick }));
  }
  return withShopifyVisits(o, touches);
}

/** Where an order with no click at all comes from: Shop app orders were placed in the Shop app, not on the website. */
export const noTouchChannel = (salesChannel: string | null) => (salesChannel === "shop" ? "shop_app" : "direct");

type OrderVisitFields = { processedAt: Date; landingSite: string | null; referringSite: string | null; visits: unknown };

/** One of Shopify's recorded visits as a touchpoint, at the time it happened, with its UTM tags. */
function visitTouch(v: ShopifyVisit): Touch | null {
  const ts = Date.parse(v.at);
  if (!Number.isFinite(ts)) return null;
  let u: URL;
  try { u = new URL(v.url || "https://syruvia.com/"); } catch { u = new URL("https://syruvia.com/"); }
  for (const [k, x] of Object.entries(v.utm ?? {})) u.searchParams.set(`utm_${k}`, x);
  const c = classifyLanding({ url: u.toString(), referrer: v.ref });
  return { ts, channel: c.channel, platform: touchPlatform(c), campaignId: c.campaignId ?? c.campaign };
}

/**
 * Touchpoints from Shopify's record of the visits before an order (first and last visit,
 * with times and UTM tags), added to what the pixel saw:
 *  - the pixel saw nothing for this person: Shopify's first and last visit;
 *  - the pixel saw something: Shopify's first visit when it is more than 30 minutes older
 *    than anything the pixel saw (before the pixel existed, or on another device), and its
 *    last visit when it is more than 30 minutes newer than the pixel's last (the buying visit
 *    happened where the pixel could not see it).
 * Orders loaded before Shopify's visits were stored keep the old fallback: the first
 * landing page and referrer, placed just before the order.
 */
/**
 * The pixel's touchpoints merged with Shopify's visit record (see shopifyTouches). Also: when
 * the pixel missed a visit's landing page (it starts recording on the second page, so the
 * session has no source and looks "direct"), Shopify's record of that same visit, with its
 * source, replaces the pixel's direct touch. "Same visit" = the pixel's direct session began
 * between 2 minutes before and 30 minutes after Shopify's visit with a source.
 */
export function withShopifyVisits(o: OrderVisitFields, pixel: Touch[]): Touch[] {
  const v = o.visits as ShopifyVisits | null;
  const orderTs = o.processedAt.getTime();
  const sourced = v ? [v.first, v.last].map((x) => (x ? visitTouch(x) : null)).filter((t): t is Touch => !!t && t.channel !== "direct" && t.ts <= orderTs) : [];
  const out: Touch[] = [];
  for (const t of pixel) {
    const same = t.channel === "direct" ? sourced.find((s) => t.ts >= s.ts - 2 * 60_000 && t.ts <= s.ts + 30 * 60_000) : undefined;
    out.push(same ? { ...same } : t);
  }
  for (const t of shopifyTouches(o, pixel)) if (!out.some((h) => h.ts === t.ts && h.channel === t.channel)) out.push(t);
  return out;
}

export function shopifyTouches(o: OrderVisitFields, pixel: Touch[]): Touch[] {
  const v = o.visits as ShopifyVisits | null;
  const orderTs = o.processedAt.getTime();
  if (!v) {
    if (pixel.length || !o.landingSite) return [];
    const c = classifyLanding({ url: o.landingSite, referrer: o.referringSite });
    return [{ ts: orderTs - 60_000, channel: c.channel, platform: touchPlatform(c), campaignId: c.campaignId ?? c.campaign }];
  }
  const first = v.first ? visitTouch(v.first) : null;
  const last = v.last ? visitTouch(v.last) : null;
  const ok = (t: Touch | null): t is Touch => !!t && t.ts <= orderTs;
  if (!pixel.length) return [first, last && first && last.ts === first.ts ? null : last].filter(ok);
  const earliest = Math.min(...pixel.map((t) => t.ts));
  const latest = Math.max(...pixel.map((t) => t.ts));
  const out: Touch[] = [];
  if (ok(first) && first.ts < earliest - 30 * 60_000) out.push(first);
  // The visit that led to the order, when the pixel's last visit is well before it (bought on
  // another device or browser, or the pixel was blocked on that visit).
  if (ok(last) && last.ts > latest + 30 * 60_000 && (!first || last.ts !== first.ts)) out.push(last);
  return out;
}
