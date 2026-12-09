// Google Ads API (REST, GAQL). Env: GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET,
// GOOGLE_ADS_REFRESH_TOKEN, GOOGLE_ADS_CUSTOMER_IDS (comma), optional GOOGLE_ADS_LOGIN_CUSTOMER_ID (manager).
import { markSync, num, replaceStats, upsertEntity, type StatRow } from "./ads-common";

const V = process.env.GOOGLE_ADS_API_VERSION || "v26";

async function accessToken() {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_ADS_CLIENT_ID!, client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET!, refresh_token: process.env.GOOGLE_ADS_REFRESH_TOKEN!, grant_type: "refresh_token" }) });
  const j = await r.json();
  if (!j.access_token) throw new Error(`Google OAuth: ${JSON.stringify(j).slice(0, 200)}`);
  return j.access_token as string;
}

async function search(customer: string, token: string, query: string) {
  const out: Record<string, Record<string, unknown>>[] = [];
  let pageToken: string | undefined;
  do {
    const r = await fetch(`https://googleads.googleapis.com/${V}/customers/${customer}/googleAds:search`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN!, "content-type": "application/json", ...(process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID ? { "login-customer-id": process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID } : {}) },
      body: JSON.stringify({ query, pageToken }),
    });
    const j = await r.json();
    if (j.error) throw new Error(`Google Ads: ${j.error.message}`);
    out.push(...(j.results ?? []));
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}

export async function syncGoogle(from: string, to: string) {
  const ids = (process.env.GOOGLE_ADS_CUSTOMER_IDS || "").split(",").map((s) => s.replace(/-/g, "").trim()).filter(Boolean);
  if (!ids.length || !process.env.GOOGLE_ADS_DEVELOPER_TOKEN) throw new Error("Google Ads is not connected");
  const token = await accessToken();
  let total = 0;
  try {
    for (const cid of ids) {
      // ad_group level covers Search/Shopping; Performance Max has no ad groups, so campaigns are added separately.
      const ag = await search(cid, token, `SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, ad_group.id, ad_group.name,
        metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value, metrics.view_through_conversions
        FROM ad_group WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`);
      const pmax = await search(cid, token, `SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type,
        metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value, metrics.view_through_conversions
        FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}' AND campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND metrics.impressions > 0`);
      const rows: StatRow[] = [];
      const toRow = (r: Record<string, Record<string, unknown>>, adsetId: string | null): StatRow => ({
        platform: "google", date: String(r.segments.date), accountId: cid, campaignId: String(r.campaign.id), adsetId, adId: null,
        spend: num(r.metrics.costMicros) / 1e6, impressions: num(r.metrics.impressions), clicks: num(r.metrics.clicks),
        platPurchases: num(r.metrics.conversions), platValue: num(r.metrics.conversionsValue),
        platPurchasesClick: num(r.metrics.conversions), platValueClick: num(r.metrics.conversionsValue), platPurchasesView: num(r.metrics.viewThroughConversions), platValueView: null,
      });
      for (const r of ag) rows.push(toRow(r, String(r.adGroup.id)));
      for (const r of pmax) rows.push(toRow(r, null));
      await replaceStats("google", cid, from, to, rows);
      const seen = new Set<string>();
      for (const r of [...ag, ...pmax]) {
        const c = String(r.campaign.id);
        if (!seen.has(c)) { seen.add(c); await upsertEntity({ platform: "google", level: "campaign", externalId: c, accountId: cid, name: String(r.campaign.name), status: String(r.campaign.status), objective: String(r.campaign.advertisingChannelType) }); }
        if (r.adGroup && !seen.has(`ag${r.adGroup.id}`)) { seen.add(`ag${r.adGroup.id}`); await upsertEntity({ platform: "google", level: "adset", externalId: String(r.adGroup.id), accountId: cid, campaignId: c, name: String(r.adGroup.name) }); }
      }
      total += rows.length;
    }
    await markSync("google", true, total);
  } catch (e) { await markSync("google", false, total, String(e)); throw e; }
  return total;
}
