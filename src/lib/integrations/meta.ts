// Meta Marketing API: ad-level daily insights and creatives.
// Env: META_ACCESS_TOKEN (system user token, ads_read), META_AD_ACCOUNTS (comma list of numeric ids).
import { markSync, num, replaceStats, upsertEntity, type StatRow } from "./ads-common";

const V = process.env.META_API_VERSION || "v26.0";
const G = `https://graph.facebook.com/${V}`;

async function get<T>(url: string): Promise<T> {
  for (let a = 0; a < 5; a++) {
    const r = await fetch(url);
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
const PURCHASE = ["offsite_conversion.fb_pixel_purchase", "omni_purchase", "purchase"];
const pick = (acts: Action[] | undefined, key?: "1d_view" | "7d_click") => {
  if (!acts) return 0;
  for (const t of PURCHASE) { const a = acts.find((x) => x.action_type === t); if (a) return num(key ? a[key] : a.value); }
  return 0;
};

export async function syncMeta(from: string, to: string) {
  const token = process.env.META_ACCESS_TOKEN;
  const accounts = (process.env.META_AD_ACCOUNTS || "").split(",").map((s) => s.trim().replace(/^act_/, "")).filter(Boolean);
  if (!token || !accounts.length) throw new Error("Meta is not connected: set META_ACCESS_TOKEN and META_AD_ACCOUNTS");
  let total = 0;
  try {
    for (const acct of accounts) {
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
      for (const r of seen.values()) {
        await upsertEntity({ platform: "meta", level: "campaign", externalId: r.campaign_id, accountId: acct, name: r.campaign_name });
        await upsertEntity({ platform: "meta", level: "adset", externalId: r.adset_id, accountId: acct, campaignId: r.campaign_id, name: r.adset_name });
      }
      // ads with creative thumbnails and landing URLs
      const ads = await all<{ id: string; name: string; status: string; adset_id: string; campaign_id: string; created_time: string; creative?: { id: string; thumbnail_url?: string; object_type?: string; video_id?: string; object_story_spec?: { link_data?: { link?: string } } } }>(
        `${G}/act_${acct}/ads?${new URLSearchParams({ access_token: token, limit: "200", fields: "id,name,status,adset_id,campaign_id,created_time,creative{id,thumbnail_url,object_type,video_id,object_story_spec}", filtering: JSON.stringify([{ field: "ad.id", operator: "IN", value: [...seen.keys()].slice(0, 500) }]) })}`);
      for (const a of ads) {
        await upsertEntity({ platform: "meta", level: "ad", externalId: a.id, accountId: acct, campaignId: a.campaign_id, adsetId: a.adset_id, name: a.name, status: a.status,
          thumbnail: a.creative?.thumbnail_url ?? null, creativeId: a.creative?.id ?? null, landingUrl: a.creative?.object_story_spec?.link_data?.link ?? null,
          format: a.creative?.video_id || a.creative?.object_type === "VIDEO" ? "video" : a.creative?.object_type?.toLowerCase() ?? null, createdTime: a.created_time ? new Date(a.created_time) : null });
      }
      total += stats.length;
    }
    await markSync("meta", true, total);
  } catch (e) { await markSync("meta", false, total, String(e)); throw e; }
  return total;
}
