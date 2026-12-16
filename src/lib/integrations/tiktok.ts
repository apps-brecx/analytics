// TikTok Marketing API v1.3 integrated report. Auth: Connect TikTok on the
// Connections page (or TIKTOK_ACCESS_TOKEN + TIKTOK_ADVERTISER_IDS).
import { tiktokCreds } from "../connect/creds";
import { markSync, num, replaceStats, upsertEntity, type StatRow } from "./ads-common";

const BASE = "https://business-api.tiktok.com/open_api/v1.3";

let TOKEN = "";
async function tt<T>(path: string, params: Record<string, string>): Promise<T> {
  const r = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, { headers: { "Access-Token": TOKEN } });
  const j = await r.json();
  if (j.code !== 0) throw new Error(`TikTok: ${j.message}`);
  return j.data as T;
}

export async function syncTikTok(from: string, to: string) {
  const c = await tiktokCreds();
  const ids = c.advertiserIds;
  if (!ids.length || !c.token) throw new Error("TikTok is not connected: press Connect TikTok on the Connections page");
  TOKEN = c.token;
  let total = 0;
  // Each account on its own: one the platform refuses must not stop the others from updating.
  const failed: string[] = [];
  try {
    for (const adv of ids) try {
      const rows: StatRow[] = [];
      const names = new Map<string, { campaign_name: string; adgroup_name: string; ad_name: string; campaign_id: string; adgroup_id: string }>();
      let page = 1;
      for (;;) {
        type R = { dimensions: { ad_id: string; stat_time_day: string }; metrics: Record<string, string> };
        const d = await tt<{ list: R[]; page_info: { total_page: number } }>("/report/integrated/get/", {
          advertiser_id: adv, report_type: "BASIC", data_level: "AUCTION_AD", dimensions: JSON.stringify(["ad_id", "stat_time_day"]),
          metrics: JSON.stringify(["campaign_id", "campaign_name", "adgroup_id", "adgroup_name", "ad_name", "spend", "impressions", "clicks", "video_watched_2s", "video_views_p50", "video_views_p100", "complete_payment", "total_complete_payment_rate", "complete_payment_roas"]),
          start_date: from, end_date: to, page: String(page), page_size: "1000",
        });
        for (const r of d.list) {
          const m = r.metrics;
          const spend = num(m.spend);
          rows.push({ platform: "tiktok", date: r.dimensions.stat_time_day.slice(0, 10), accountId: adv, campaignId: m.campaign_id, adsetId: m.adgroup_id, adId: r.dimensions.ad_id,
            spend, impressions: num(m.impressions), clicks: num(m.clicks), video3s: num(m.video_watched_2s), videoP50: num(m.video_views_p50), videoP100: num(m.video_views_p100),
            platPurchases: num(m.complete_payment), platValue: spend * num(m.complete_payment_roas) });
          names.set(r.dimensions.ad_id, { campaign_name: m.campaign_name, adgroup_name: m.adgroup_name, ad_name: m.ad_name, campaign_id: m.campaign_id, adgroup_id: m.adgroup_id });
        }
        if (page >= d.page_info.total_page) break;
        page++;
      }
      await replaceStats("tiktok", adv, from, to, rows);
      for (const [adId, n] of names) {
        await upsertEntity({ platform: "tiktok", level: "campaign", externalId: n.campaign_id, accountId: adv, name: n.campaign_name });
        await upsertEntity({ platform: "tiktok", level: "adset", externalId: n.adgroup_id, accountId: adv, campaignId: n.campaign_id, name: n.adgroup_name });
        await upsertEntity({ platform: "tiktok", level: "ad", externalId: adId, accountId: adv, campaignId: n.campaign_id, adsetId: n.adgroup_id, name: n.ad_name, format: "video" });
      }
      total += rows.length;
    } catch (e) { failed.push(`${adv}: ${(e as Error).message}`); }
    if (failed.length) throw new Error(failed.join("; "));
    await markSync("tiktok", true, total);
  } catch (e) { await markSync("tiktok", false, total, String(e)); throw e; }
  return total;
}
