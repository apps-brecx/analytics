// The ad signals job: check the platforms, refresh privacy flags, work out the audiences,
// and send only the feeds Meilech has turned on (Ad signals page). Runs hourly inside the web service.
import { createHash } from "node:crypto";
import { prisma } from "../db";
import { metaCreds } from "../connect/creds";
import { runChecks } from "./check";
import { AUDIENCE_CHANNELS, getConfig, type AdSignalsConfig } from "./config";
import { refreshPrivacy } from "./privacy";
import { diff, members, preview, SEGMENTS, type SegmentKey } from "./segments";
import { ensureMetaAudience, metaAdd, metaRemove, metaSendPurchases, type MetaPurchase } from "./meta";
import { rememberGoogleRequests } from "../lift/platforms";
import { ensureUserList, googleAudienceChange, googleSendPurchases, googleSession, type Purchase } from "./google";

type Sender = {
  ensure: (name: string, existing?: string | null) => Promise<{ id: string; created: boolean }>;
  add: (id: string, hashes: string[]) => Promise<void>;
  remove: (id: string, hashes: string[]) => Promise<void>;
};

/** Bring one platform audience in line with the segment, sending only what changed since the last run. */
async function syncAudience(platform: "meta" | "google", accountId: string, key: SegmentKey, want: string[], s: Sender) {
  const id = `${platform}:${accountId}:${key}`;
  const row = await prisma.adAudience.upsert({ where: { id }, create: { id, platform, accountId, segment: key }, update: {} });
  try {
    const name = SEGMENTS.find((x) => x.key === key)!.name;
    const ext = await s.ensure(name, row.externalId);
    // A new (or re-created) audience starts empty: forget what we had sent to the old one.
    if (ext.created || ext.id !== row.externalId) { await prisma.adAudienceMember.deleteMany({ where: { audienceId: id } }); await prisma.adAudience.update({ where: { id }, data: { externalId: ext.id, size: 0 } }); }
    const sent = (await prisma.adAudienceMember.findMany({ where: { audienceId: id }, select: { hash: true } })).map((m) => m.hash);
    const d = diff(sent, want);
    if (d.add.length) {
      await s.add(ext.id, d.add);
      for (let i = 0; i < d.add.length; i += 5000) await prisma.adAudienceMember.createMany({ data: d.add.slice(i, i + 5000).map((hash) => ({ audienceId: id, hash })), skipDuplicates: true });
    }
    if (d.remove.length) {
      await s.remove(ext.id, d.remove);
      for (let i = 0; i < d.remove.length; i += 5000) await prisma.adAudienceMember.deleteMany({ where: { audienceId: id, hash: { in: d.remove.slice(i, i + 5000) } } });
    }
    await prisma.adAudience.update({ where: { id }, data: { size: want.length, syncedAt: new Date(), error: null } });
    return { added: d.add.length, removed: d.remove.length };
  } catch (e) {
    await prisma.adAudience.update({ where: { id }, data: { error: (e as Error).message.slice(0, 500) } });
    return { error: (e as Error).message };
  }
}

type OrderRow = { id: string; name: string; at: Date; subtotal: number; total: number; h: string | null; vid: string | null; gclid: string | null; fbclid: string | null; fbAt: Date | null; ua: string | null; ip: string | null; landing: string | null };

/**
 * Online Store orders from 3 hours to 7 days ago that this platform has not had yet, with what our own
 * pixel saw for the buyer: their latest ad click before the order and their browser. Customers who
 * opted out of data sharing, or declined marketing cookies on their last visit, are left out.
 */
async function ordersToSend(platform: "google" | "meta"): Promise<OrderRow[]> {
  return prisma.$queryRaw<OrderRow[]>`
    SELECT o.id, o.name, o."processedAt" AS at, (o."grossSales" - o.discounts)::float AS subtotal, o."totalSales"::float AS total, o."emailHash" AS h, o."visitorId" AS vid,
      g."clickId" AS gclid, f."clickId" AS fbclid, f."startedAt" AS "fbAt",
      (to_jsonb(l) ->> 'userAgent') AS ua, (to_jsonb(l) ->> 'ip') AS ip, o."landingSite" AS landing
    FROM "Order" o
    LEFT JOIN LATERAL (SELECT x."clickId" FROM (
        SELECT s."clickId", s."startedAt" FROM "WebSession" s WHERE s."visitorId" = o."visitorId" AND s."clickIdType" = 'gclid'
          AND s."startedAt" <= o."processedAt" AND s."startedAt" > o."processedAt" - interval '90 days'
        -- an ad click in the middle of a visit (the visit carries on, the click is a campaign_click event)
        UNION ALL SELECT e.props ->> 'clickId', e.ts FROM "Event" e WHERE e.type = 'campaign_click' AND e."visitorId" = o."visitorId" AND e.props ->> 'clickIdType' = 'gclid'
          AND e.ts <= o."processedAt" AND e.ts > o."processedAt" - interval '90 days'
      ) x ORDER BY x."startedAt" DESC LIMIT 1) g ON true
    LEFT JOIN LATERAL (SELECT x."clickId", x."startedAt" FROM (
        SELECT s."clickId", s."startedAt" FROM "WebSession" s WHERE s."visitorId" = o."visitorId" AND s."clickIdType" = 'fbclid'
          AND s."startedAt" <= o."processedAt" AND s."startedAt" > o."processedAt" - interval '7 days'
        UNION ALL SELECT e.props ->> 'clickId', e.ts FROM "Event" e WHERE e.type = 'campaign_click' AND e."visitorId" = o."visitorId" AND e.props ->> 'clickIdType' = 'fbclid'
          AND e.ts <= o."processedAt" AND e.ts > o."processedAt" - interval '7 days'
      ) x ORDER BY x."startedAt" DESC LIMIT 1) f ON true
    LEFT JOIN LATERAL (SELECT s.* FROM "WebSession" s WHERE s."visitorId" = o."visitorId" AND s."startedAt" <= o."processedAt" ORDER BY s."startedAt" DESC LIMIT 1) l ON true
    WHERE o."channelKey" = 'online_store' AND NOT o.test AND o."cancelledAt" IS NULL AND coalesce(o.country, 'US') = 'US'
      AND o."processedAt" BETWEEN now() - interval '7 days' AND now() - interval '3 hours'
      AND NOT EXISTS (SELECT 1 FROM "AdConversionSent" a WHERE a.platform = ${platform} AND a."orderId" = o.id)
      AND NOT EXISTS (SELECT 1 FROM "CustomerPrivacy" cp WHERE cp."customerId" = o."customerId" AND cp."dataSaleOptOut")
      AND coalesce(to_jsonb(l) ->> 'marketing', 'true') <> 'false' -- the shopper declined marketing cookies on the site
    ORDER BY o."processedAt" LIMIT 4000`;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const markSent = async (platform: string, ids: string[]) => {
  for (let i = 0; i < ids.length; i += 2000) await prisma.adConversionSent.createMany({ data: ids.slice(i, i + 2000).map((orderId) => ({ platform, orderId })), skipDuplicates: true });
};

async function googlePurchases(cfg: AdSignalsConfig) {
  if (!cfg.googleAction) return "no conversion action chosen on the Ad signals page";
  const { c, token } = await googleSession();
  const rows: (Purchase & { orderId: string })[] = (await ordersToSend("google")).filter((r) => r.h || r.gclid).map((r) => ({
    orderId: r.id, transactionId: cfg.googleTxid === "name" ? r.name.replace(/^#/, "") : r.id, at: r.at,
    value: cfg.googleValue === "total" ? r.total : r.subtotal, emailHash: r.h, gclid: r.gclid }));
  const requests = rows.length ? await googleSendPurchases(c, token, c.customerIds[0], cfg.googleAction, rows) : [];
  await rememberGoogleRequests(requests).catch((e) => console.error("rememberGoogleRequests", e));
  await markSent("google", rows.map((r) => r.orderId));
  return { sent: rows.length, withClickId: rows.filter((r) => r.gclid).length };
}

async function metaPurchases(cfg: AdSignalsConfig) {
  const c = await metaCreds();
  if (!c.token) return "Meta is not connected";
  const all = await ordersToSend("meta");
  // Meta needs the shopper's browser for a website event; orders our pixel did not see wait (up to 7 days) and are then skipped.
  const rows: MetaPurchase[] = all.filter((r) => r.ua).map((r) => ({
    orderId: r.id, at: r.at, value: r.subtotal, emailHash: r.h, visitorHash: r.vid ? sha(r.vid) : null,
    fbc: r.fbclid && r.fbAt ? `fb.1.${r.fbAt.getTime()}.${r.fbclid}` : null, ua: r.ua!, ip: r.ip,
    url: `https://syruvia.com${r.landing && r.landing.startsWith("/") ? r.landing.split("?")[0] : "/"}` }));
  const received = rows.length ? await metaSendPurchases(c.token, cfg.metaDataset, rows) : 0;
  await markSent("meta", rows.map((r) => r.orderId));
  return { sent: rows.length, received, waitingForBrowserInfo: all.length - rows.length };
}

export async function runAdSignals(opts: { checkOnly?: boolean } = {}) {
  const out: Record<string, unknown> = {};
  const check = await runChecks();
  out.check = { meta: check.meta.ok ? `ads_management ${check.meta.canManage ? "yes" : "no"}` : check.meta.error, google: check.google.ok ? `upload ${check.google.canUpload ? "yes" : "no"}` : check.google.error };
  if (opts.checkOnly) return out;

  out.privacy = await refreshPrivacy().catch((e) => (e as Error).message);
  const pv = await preview();
  const value = { at: new Date().toISOString(), channels: AUDIENCE_CHANNELS(), ...pv } as object;
  await prisma.setting.upsert({ where: { key: "ad_signals_preview" }, create: { key: "ad_signals_preview", value }, update: { value } });
  out.audiences = Object.fromEntries(pv.segments.map((s) => [s.key, s.count]));

  const cfg = await getConfig();
  const chosen = SEGMENTS.filter((s) => cfg.segments.includes(s.key));
  if ((cfg.feeds.meta_audiences || cfg.feeds.google_audiences) && chosen.length) {
    const want = new Map<SegmentKey, string[]>();
    for (const s of chosen) want.set(s.key, await members(s.key));
    if (cfg.feeds.meta_audiences) {
      const c = await metaCreds();
      const accounts = cfg.metaAccounts.length ? cfg.metaAccounts : c.accounts;
      const r: Record<string, unknown> = {};
      for (const a of accounts) for (const s of chosen) {
        r[`${a}:${s.key}`] = await syncAudience("meta", a, s.key, want.get(s.key)!, {
          ensure: (name, ex) => ensureMetaAudience(c.token, a, name, ex), add: (id, h) => metaAdd(c.token, id, h), remove: (id, h) => metaRemove(c.token, id, h) });
      }
      out.meta = r;
    }
    if (cfg.feeds.google_audiences && !cfg.googleTermsAt) out.google = "waiting: Google's Customer Match terms not accepted on the Ad signals page";
    else if (cfg.feeds.google_audiences) {
      try {
        const { c, token } = await googleSession();
        const r: Record<string, unknown> = {};
        for (const cid of c.customerIds) for (const s of chosen) {
          r[`${cid}:${s.key}`] = await syncAudience("google", cid, s.key, want.get(s.key)!, {
            ensure: (name, ex) => ensureUserList(c, token, cid, name, ex),
            add: (id, h) => googleAudienceChange(c, token, cid, id, h, "ingest"), remove: (id, h) => googleAudienceChange(c, token, cid, id, h, "remove") });
        }
        out.google = r;
      } catch (e) { out.google = (e as Error).message; }
    }
  }
  if (cfg.feeds.google_purchases) out.googlePurchases = await googlePurchases(cfg).catch((e) => (e as Error).message);
  if (cfg.feeds.meta_purchases) out.metaPurchases = await metaPurchases(cfg).catch((e) => (e as Error).message);
  await prisma.setting.upsert({ where: { key: "ad_signals_last_run" }, create: { key: "ad_signals_last_run", value: { at: new Date().toISOString(), ...out } as object }, update: { value: { at: new Date().toISOString(), ...out } as object } });
  return out;
}
