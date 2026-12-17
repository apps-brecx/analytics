// Meta Marketing API: ad-level daily insights and creatives.
// Auth: Connect Meta on the Connections page (or META_ACCESS_TOKEN + META_AD_ACCOUNTS).
import { metaCreds } from "../connect/creds";
import { prisma } from "../db";
import { STORE_TZ } from "../tz";
import { accountDays, markSync, num, replaceHourly, replaceStats, toStoreHour, upsertEntity, type StatRow } from "./ads-common";

const V = process.env.META_API_VERSION || "v26.0";
const G = `https://graph.facebook.com/${V}`;

// Meta reports how much of the rate limit is used on every answer; the frequent
// refresh reads it and holds off before Meta starts refusing calls.
const usage = ((globalThis as unknown as { __saMetaUsage?: { pct: number; at: number } }).__saMetaUsage ??= { pct: 0, at: 0 });
function noteUsage(h: Headers) {
  let pct = 0;
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (typeof x === "number" && /util_pct|call_count|total_time|total_cputime/.test(k)) pct = Math.max(pct, x); else walk(x); }
  };
  for (const name of ["x-fb-ads-insights-throttle", "x-business-use-case-usage", "x-ad-account-usage", "x-app-usage"]) {
    const raw = h.get(name);
    if (raw) { try { walk(JSON.parse(raw)); } catch { /* not JSON */ } }
  }
  usage.pct = pct; usage.at = Date.now();
}
/** Share of Meta's rate limit used, 0-100, as of the last call in the past 15 minutes. */
export const metaUsagePct = () => (Date.now() - usage.at < 900_000 ? usage.pct : 0);

async function get<T>(url: string): Promise<T> {
  for (let a = 0; a < 5; a++) {
    const r = await fetch(url);
    noteUsage(r.headers);
    const j = await r.json();
    if (j.error) {
      if ([4, 17, 32, 613, 80000, 80004].includes(j.error.code)) { await new Promise((s) => setTimeout(s, 5000 * (a + 1))); continue; }
      throw new Error(`Meta: ${j.error.message}`);
    }
    return j as T;
  }
  throw new Error("Meta: rate limited");
}

async function all<T>(first: string): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = first;
  while (url) { const j: { data: T[]; paging?: { next?: string } } = await get(url); out.push(...j.data); url = j.paging?.next ?? null; }
  return out;
}

type Action = { action_type: string; value: string; "1d_view"?: string; "7d_click"?: string };
// "Purchases" as Ads Manager shows it (website, Shops and app together) comes first; website-only is the fallback.
const PURCHASE = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"];
const pick = (acts: Action[] | undefined, key?: "1d_view" | "7d_click") => {
  if (!acts) return 0;
  for (const t of PURCHASE) { const a = acts.find((x) => x.action_type === t); if (a) return num(key ? a[key] : a.value); }
  return 0;
};

/** Meta's own totals per ad account and calendar month (one row each), for checking what we stored against Meta. */
export async function metaAccountMonthly(from: string, to: string) {
  const { token, accounts } = await metaCreds();
  if (!token || !accounts.length) return [];
  const out: { accountId: string; month: string; spend: number; impressions: number; clicks: number; purchases: number; value: number }[] = [];
  for (const acct of accounts) {
    const q = new URLSearchParams({ access_token: token, level: "account", time_increment: "monthly", fields: "spend,impressions,inline_link_clicks,actions,action_values", limit: "100",
      time_range: JSON.stringify({ since: from, until: to }), use_unified_attribution_setting: "true" });
    type Row = Record<string, string> & { actions?: Action[]; action_values?: Action[]; date_start: string };
    for (const r of await all<Row>(`${G}/act_${acct}/insights?${q}`)) {
      out.push({ accountId: acct, month: r.date_start.slice(0, 7), spend: num(r.spend), impressions: num(r.impressions), clicks: num(r.inline_link_clicks), purchases: pick(r.actions), value: pick(r.action_values) });
    }
  }
  return out;
}

/** Meta's own totals for the given ads over a date range (one row per ad), for spot-checking stored ad stats. */
export async function metaAdTotals(adIds: string[], from: string, to: string, daily = false) {
  const { token, accounts } = await metaCreds();
  if (!token || !accounts.length || !adIds.length) return [];
  const out: { adId: string; date: string; spend: number; impressions: number; clicks: number; purchases: number; value: number }[] = [];
  for (const acct of accounts) {
    const q = new URLSearchParams({ access_token: token, level: "ad", fields: "ad_id,spend,impressions,inline_link_clicks,actions,action_values", limit: "500",
      time_range: JSON.stringify({ since: from, until: to }), use_unified_attribution_setting: "true",
      filtering: JSON.stringify([{ field: "ad.id", operator: "IN", value: adIds }]) });
    if (daily) q.set("time_increment", "1");
    type Row = Record<string, string> & { actions?: Action[]; action_values?: Action[] };
    for (const r of await all<Row>(`${G}/act_${acct}/insights?${q}`)) {
      out.push({ adId: r.ad_id, date: r.date_start, spend: num(r.spend), impressions: num(r.impressions), clicks: num(r.inline_link_clicks), purchases: pick(r.actions), value: pick(r.action_values) });
    }
  }
  return out;
}

/** Each selected ad account as Meta reports it now: whether the token can read it and its status. */
export async function metaAccountsStatus() {
  const { token, accounts } = await metaCreds();
  if (!token) return null;
  const STATUS: Record<number, string> = { 1: "active", 2: "disabled", 3: "unsettled (payment due)", 7: "pending risk review", 8: "pending settlement", 9: "in grace period", 100: "pending closure", 101: "closed" };
  const out: { id: string; name: string; status: string; ok: boolean }[] = [];
  for (const acct of accounts) {
    try {
      const a = await get<{ name: string; account_status: number }>(`${G}/act_${acct}?${new URLSearchParams({ access_token: token, fields: "name,account_status" })}`);
      out.push({ id: acct, name: a.name, status: STATUS[a.account_status] ?? `status ${a.account_status}`, ok: true });
    } catch (e) { out.push({ id: acct, name: acct, status: (e as Error).message.slice(0, 150), ok: false }); }
  }
  return out;
}

/**
 * `light` is for the every-few-minutes refresh: spend and results only, and
 * names/creatives are fetched just for campaigns and ads we haven't seen before.
 */
export async function syncMeta(from: string, to: string, opts: { light?: boolean } = {}) {
  const { token, accounts } = await metaCreds();
  if (!token || !accounts.length) throw new Error("Meta is not connected: press Connect Meta on the Connections page and tick the ad accounts");
  let total = 0;
  // Each ad account on its own: one account Meta refuses (disabled, permission taken away) must not stop the
  // others' spend from updating. Any failure is still reported, after the rest are done.
  const failed: string[] = [];
  try {
    for (const acct of accounts) try {
      const fields = "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,inline_link_clicks,actions,action_values,video_thruplay_watched_actions,video_p50_watched_actions,video_p100_watched_actions,video_play_actions";
      const q = new URLSearchParams({ access_token: token, level: "ad", time_increment: "1", fields, limit: "500",
        time_range: JSON.stringify({ since: from, until: to }), action_attribution_windows: JSON.stringify(["7d_click", "1d_view"]), use_unified_attribution_setting: "true" });
      type Row = Record<string, string> & { actions?: Action[]; action_values?: Action[]; video_play_actions?: Action[]; video_p50_watched_actions?: Action[]; video_p100_watched_actions?: Action[]; date_start: string };
      const rows = await all<Row>(`${G}/act_${acct}/insights?${q}`);
      const stats: StatRow[] = rows.map((r) => ({
        platform: "meta", date: r.date_start, accountId: acct, campaignId: r.campaign_id, adsetId: r.adset_id, adId: r.ad_id,
        spend: num(r.spend), impressions: num(r.impressions), reach: num(r.reach), clicks: num(r.inline_link_clicks),
        video3s: r.video_play_actions ? num(r.video_play_actions[0]?.value) : null,
        videoP50: r.video_p50_watched_actions ? num(r.video_p50_watched_actions[0]?.value) : null,
        videoP100: r.video_p100_watched_actions ? num(r.video_p100_watched_actions[0]?.value) : null,
        platPurchases: pick(r.actions), platValue: pick(r.action_values),
        platPurchasesClick: pick(r.actions, "7d_click"), platValueClick: pick(r.action_values, "7d_click"),
        platPurchasesView: pick(r.actions, "1d_view"), platValueView: pick(r.action_values, "1d_view"),
      }));
      await replaceStats("meta", acct, from, to, stats);
      const seen = new Map<string, Row>();
      for (const r of rows) seen.set(r.ad_id, r);
      const known = opts.light ? new Set((await prisma.adEntity.findMany({ where: { platform: "meta", accountId: acct }, select: { id: true } })).map((e) => e.id)) : new Set<string>();
      const newAds = [...seen.keys()].filter((id) => !known.has(`meta:ad:${id}`));
      for (const r of seen.values()) {
        if (known.has(`meta:campaign:${r.campaign_id}`) && known.has(`meta:adset:${r.adset_id}`)) continue;
        await upsertEntity({ platform: "meta", level: "campaign", externalId: r.campaign_id, accountId: acct, name: r.campaign_name });
        await upsertEntity({ platform: "meta", level: "adset", externalId: r.adset_id, accountId: acct, campaignId: r.campaign_id, name: r.adset_name });
      }
      // ads with creative thumbnails and landing URLs
      const ads = !newAds.length ? [] : await all<{ id: string; name: string; status: string; adset_id: string; campaign_id: string; created_time: string; creative?: { id: string; thumbnail_url?: string; object_type?: string; video_id?: string; object_story_spec?: { link_data?: { link?: string } } } }>(
        `${G}/act_${acct}/ads?${new URLSearchParams({ access_token: token, limit: "200", fields: "id,name,status,adset_id,campaign_id,created_time,creative{id,thumbnail_url,object_type,video_id,object_story_spec}", filtering: JSON.stringify([{ field: "ad.id", operator: "IN", value: newAds.slice(0, 500) }]) })}`);
      for (const a of ads) {
        await upsertEntity({ platform: "meta", level: "ad", externalId: a.id, accountId: acct, campaignId: a.campaign_id, adsetId: a.adset_id, name: a.name, status: a.status,
          thumbnail: a.creative?.thumbnail_url ?? null, creativeId: a.creative?.id ?? null, landingUrl: a.creative?.object_story_spec?.link_data?.link ?? null,
          format: a.creative?.video_id || a.creative?.object_type === "VIDEO" ? "video" : a.creative?.object_type?.toLowerCase() ?? null, createdTime: a.created_time ? new Date(a.created_time) : null });
      }
      // Spend by hour for one-day charts. A failure here leaves those charts spreading the day evenly; it must not stop the daily figures.
      await metaHourlyAccount(token, acct, from, to).catch((e) => console.error("[meta hourly]", (e as Error).message));
      if (!opts.light) await refreshMetaStatus(acct, token).catch((e) => console.error("[meta status]", (e as Error).message));
      total += stats.length;
    } catch (e) { failed.push(`act_${acct}: ${(e as Error).message}`); }
    if (failed.length) throw new Error(failed.join("; "));
    await markSync("meta", true, total);
  } catch (e) { await markSync("meta", false, total, String(e)); throw e; }
  return total;
}

/**
 * What is switched on right now: Meta's effective status (ACTIVE only when the ad, its ad set and its
 * campaign all run) for every campaign, ad set and ad in the account, so the channel page can list
 * what is live. Campaigns and ad sets are added if new; ads only get their status updated (new ads
 * are read with their thumbnails by syncMeta once they spend).
 */
async function refreshMetaStatus(acct: string, token: string) {
  type E = { id: string; name: string; effective_status: string; campaign_id?: string };
  const q = (fields: string) => new URLSearchParams({ access_token: token, limit: "500", fields });
  const camps = await all<E>(`${G}/act_${acct}/campaigns?${q("id,name,effective_status")}`);
  for (const c of camps) await upsertEntity({ platform: "meta", level: "campaign", externalId: c.id, accountId: acct, name: c.name, status: c.effective_status });
  const sets = await all<E>(`${G}/act_${acct}/adsets?${q("id,name,effective_status,campaign_id")}`);
  for (const a of sets) await upsertEntity({ platform: "meta", level: "adset", externalId: a.id, accountId: acct, campaignId: a.campaign_id ?? null, name: a.name, status: a.effective_status });
  const ads = await all<{ id: string; effective_status: string }>(`${G}/act_${acct}/ads?${q("id,effective_status")}`);
  const byStatus = new Map<string, string[]>();
  for (const a of ads) byStatus.set(a.effective_status, [...(byStatus.get(a.effective_status) ?? []), a.id]);
  for (const [status, ids] of byStatus) for (let i = 0; i < ids.length; i += 500) {
    await prisma.adEntity.updateMany({ where: { platform: "meta", level: "ad", externalId: { in: ids.slice(i, i + 500) } }, data: { status } });
  }
}

const metaTz = new Map<string, string>();

/** Spend per hour for one ad account (Meta's hours in the account's time zone, turned into store hours). */
async function metaHourlyAccount(token: string, acct: string, from: string, to: string) {
  let tz = metaTz.get(acct);
  if (!tz) {
    tz = (await get<{ timezone_name?: string }>(`${G}/act_${acct}?${new URLSearchParams({ access_token: token, fields: "timezone_name" })}`)).timezone_name ?? STORE_TZ;
    metaTz.set(acct, tz);
  }
  const HOUR = "hourly_stats_aggregated_by_advertiser_time_zone";
  const q = new URLSearchParams({ access_token: token, level: "account", time_increment: "1", fields: "spend", breakdowns: HOUR, limit: "500",
    time_range: JSON.stringify(accountDays(from, to, tz, STORE_TZ)) });
  const rows = await all<Record<string, string>>(`${G}/act_${acct}/insights?${q}`);
  // "13:00:00 - 13:59:59" is 1pm in the account's zone.
  const hours = rows.map((r) => ({ ...toStoreHour(r.date_start, Number(String(r[HOUR]).slice(0, 2)), tz, STORE_TZ), spend: num(r.spend) }));
  return replaceHourly("meta", acct, from, to, hours);
}

/** Hourly spend only, for every connected Meta ad account (used to load past days once). */
export async function syncMetaHourly(from: string, to: string) {
  const { token, accounts } = await metaCreds();
  if (!token || !accounts.length) return 0;
  let n = 0;
  for (const acct of accounts) n += await metaHourlyAccount(token, acct, from, to);
  return n;
}
