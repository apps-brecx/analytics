// Google Ads API (REST, GAQL). Auth: Connect Google Ads on the Connections page
// (or the GOOGLE_ADS_* env vars).
// Google retired developer tokens on 2026-09-09: API access now belongs to the
// Google Cloud project that owns the OAuth client (Explorer access or higher is
// needed to read real ad accounts). An old token is still sent when one is saved,
// since Google ignores the header; none is needed.
import { googleCreds } from "../connect/creds";
import { markSync, num, replaceStats, upsertEntity, type StatRow } from "./ads-common";

const V = process.env.GOOGLE_ADS_API_VERSION || "v26";

type G = Awaited<ReturnType<typeof googleCreds>>;
export async function googleAccessToken(c: G) {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken, grant_type: "refresh_token" }) });
  const j = await r.json();
  if (!j.access_token) throw new Error(`Google OAuth: ${JSON.stringify(j).slice(0, 200)}`);
  return j.access_token as string;
}

export const googleHeaders = (c: G, token: string) => ({ authorization: `Bearer ${token}`, ...(c.developerToken ? { "developer-token": c.developerToken } : {}), "content-type": "application/json", ...(c.loginCustomerId ? { "login-customer-id": c.loginCustomerId } : {}) });
export const GOOGLE_ADS_BASE = `https://googleads.googleapis.com/${V}`;

/** Google's error for a Cloud project that only has Test access, in plain words. */
export function googleAdsError(e: { message?: string; status?: string; details?: unknown } | undefined): string {
  const raw = JSON.stringify(e ?? {});
  if (/CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION|DEVELOPER_TOKEN_NOT_APPROVED/.test(raw)) return "Google has not yet approved this app to read real ad accounts (Explorer access for its Google Cloud project is pending)";
  return e?.message || "unknown error";
}

async function search(c: G, customer: string, token: string, query: string) {
  const out: Record<string, Record<string, unknown>>[] = [];
  let pageToken: string | undefined;
  do {
    const r = await fetch(`https://googleads.googleapis.com/${V}/customers/${customer}/googleAds:search`, {
      method: "POST",
      headers: googleHeaders(c, token),
      body: JSON.stringify({ query, pageToken }),
    });
    const j = await r.json();
    if (j.error) throw new Error(`Google Ads: ${googleAdsError(j.error)}`);
    out.push(...(j.results ?? []));
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}

export async function syncGoogle(from: string, to: string) {
  const c = await googleCreds();
  const ids = c.customerIds;
  if (!ids.length || !c.refreshToken) throw new Error("Google Ads is not connected: press Connect Google Ads on the Connections page");
  const token = await googleAccessToken(c);
  let total = 0;
  try {
    for (const cid of ids) {
      // ad_group level covers Search/Shopping; Performance Max has no ad groups, so campaigns are added separately.
      const ag = await search(c, cid, token, `SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, ad_group.id, ad_group.name,
        metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value, metrics.view_through_conversions
        FROM ad_group WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`);
      const pmax = await search(c, cid, token, `SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type,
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
