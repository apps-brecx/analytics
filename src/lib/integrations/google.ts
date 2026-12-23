// Google Ads API (REST, GAQL). Auth: Connect Google Ads on the Connections page
// (or the GOOGLE_ADS_* env vars).
// Google retired developer tokens on 2026-09-09: API access now belongs to the
// Google Cloud project that owns the OAuth client (Explorer access or higher is
// needed to read real ad accounts). An old token is still sent when one is saved,
// since Google ignores the header; none is needed.
import { googleCreds } from "../connect/creds";
import { prisma } from "../db";
import { STORE_TZ } from "../tz";
import { countGoogleOp, GoogleQuotaError, isDailyQuotaError, isQuotaError, markGoogleExhausted } from "./google-quota";
import { detailRows, splitTotals, adName, adFormat } from "./google-detail";
import { accountDays, markSync, num, replaceHourly, replaceStats, toStoreHour, upsertEntity, type StatRow } from "./ads-common";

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
  if (isDailyQuotaError(e as { status?: string })) return "the day's allowance of Google Ads reads is used up; it starts again at midnight Pacific (3 AM Eastern)";
  return e?.message || "unknown error";
}

/** The error to throw for a refused read. Running out of allowance has its own type, so callers can keep the numbers they have. */
export async function googleAdsFailure(e: { message?: string; status?: string; details?: unknown }, text = googleAdsError(e)): Promise<Error> {
  if (!isQuotaError(e)) return new Error(`Google Ads: ${text}`);
  if (isDailyQuotaError(e)) await markGoogleExhausted();
  return new GoogleQuotaError(`Google Ads: ${text}`);
}

export async function search(c: G, customer: string, token: string, query: string) {
  const out: Record<string, Record<string, unknown>>[] = [];
  let pageToken: string | undefined;
  await countGoogleOp(query); // further pages of the same report are free
  do {
    const r = await fetch(`https://googleads.googleapis.com/${V}/customers/${customer}/googleAds:search`, {
      method: "POST",
      headers: googleHeaders(c, token),
      body: JSON.stringify({ query, pageToken }),
    });
    const j = await r.json();
    if (j.error) throw await googleAdsFailure(j.error);
    out.push(...(j.results ?? []));
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}

/** `light`: the frequent live read, without the purchase-action diagnostic (the hourly job records that). */
export async function syncGoogle(from: string, to: string, opts: { light?: boolean } = {}) {
  const c = await googleCreds();
  const ids = c.customerIds;
  if (!ids.length || !c.refreshToken) throw new Error("Google Ads is not connected: press Connect Google Ads on the Connections page");
  const token = await googleAccessToken(c);
  let total = 0;
  let purchaseNote: string | undefined;
  let detailNote: string | undefined;
  // Each account on its own: one the platform refuses must not stop the others from updating.
  const failed: string[] = [];
  try {
    for (const cid of ids) try {
      // ad_group level covers Search/Shopping; Performance Max has no ad groups, so campaigns are added separately.
      const ag = await search(c, cid, token, `SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, ad_group.id, ad_group.name, ad_group.status,
        metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value, metrics.view_through_conversions
        FROM ad_group WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`);
      const pmax = await search(c, cid, token, `SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type,
        metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value, metrics.view_through_conversions
        FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}' AND campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND metrics.impressions > 0`);
      const rows: StatRow[] = [];
      const toRow = (r: Record<string, Record<string, unknown>>, adsetId: string | null): StatRow => ({
        platform: "google", date: String(r.segments.date), accountId: cid, campaignId: String(r.campaign.id), adsetId, adId: null,
        spend: num(r.metrics.costMicros) / 1e6, impressions: num(r.metrics.impressions), clicks: num(r.metrics.clicks),
        // Google's default "Conversions" column: every primary conversion action, on the day of the ad click.
        platPurchases: num(r.metrics.conversions), platValue: num(r.metrics.conversionsValue),
        platPurchasesClick: num(r.metrics.conversions), platValueClick: num(r.metrics.conversionsValue), platPurchasesView: num(r.metrics.viewThroughConversions), platValueView: null,
      });
      for (const r of ag) rows.push(toRow(r, String(r.adGroup.id)));
      for (const r of pmax) rows.push(toRow(r, null));
      // What we compare with orders: PURCHASES only, on the day of the purchase (Google's
      // "Conv. (by conv. time)"), like an order's date. Google's default column above puts a
      // purchase on the day of the click instead, so a short date range would miss purchases
      // whose click was before it, and it can include other conversion actions.
      try {
        const purchases = await googlePurchasesByConversionDate(c, cid, token, from, to);
        const key = (camp: string, ag: string | null, d: string) => `${d}|${camp}|${ag ?? ""}`;
        const byKey = new Map(rows.map((r) => [key(r.campaignId, r.adsetId, r.date), r]));
        for (const r of rows) { r.platPurchases = 0; r.platValue = 0; }
        for (const p of purchases) {
          let r = byKey.get(key(p.campaignId, p.adsetId, p.date));
          if (!r) {
            // A purchase on a day the ad group had no impressions (the click was earlier).
            r = { platform: "google", date: p.date, accountId: cid, campaignId: p.campaignId, adsetId: p.adsetId, adId: null, spend: 0, impressions: 0, clicks: 0, platPurchases: 0, platValue: 0, platPurchasesClick: 0, platValueClick: 0, platPurchasesView: 0, platValueView: null };
            rows.push(r); byKey.set(key(p.campaignId, p.adsetId, p.date), r);
          }
          r.platPurchases += p.purchases; r.platValue += p.value;
        }
      } catch (e) {
        // Out of allowance halfway: stop here and keep the complete rows from the last read, not half-filled ones.
        if (e instanceof GoogleQuotaError) throw e;
        // Keep Google's default column rather than nothing, and say so on the Data health page.
        purchaseNote = `purchases by purchase date unavailable, showing Google's default conversions: ${(e as Error).message.slice(0, 200)}`;
      }
      // Which conversion actions make up "purchases", so a doubled count (two purchase tags) shows up.
      if (!opts.light) await recordPurchaseActions(c, cid, token, from, to).catch(async (e) => {
        const value = { checkedAt: new Date().toISOString(), account: cid, error: String((e as Error).message ?? e).slice(0, 500) };
        await prisma.setting.upsert({ where: { key: `google_purchase_actions_${cid}` }, create: { key: `google_purchase_actions_${cid}`, value }, update: { value } }).catch(() => undefined);
      });
      // Each ad and each Performance Max asset group under those totals (the totals themselves don't change).
      const detail = await googleDetail(c, cid, token, from, to, !purchaseNote).catch((e) => { if (e instanceof GoogleQuotaError) throw e; detailNote = `ad and asset group detail unavailable: ${(e as Error).message.slice(0, 200)}`; return null; });
      const final = detail ? splitTotals(rows, detail.rows).rows : rows;
      await replaceStats("google", cid, from, to, final);
      // Spend by hour for one-day charts. A failure here leaves those charts spreading the day evenly; it must not stop the daily figures.
      await googleHourlyAccount(c, cid, token, from, to).catch((e) => console.error("[google hourly]", (e as Error).message));
      const seen = new Set<string>();
      for (const r of [...ag, ...pmax]) {
        const c = String(r.campaign.id);
        if (!seen.has(c)) { seen.add(c); await upsertEntity({ platform: "google", level: "campaign", externalId: c, accountId: cid, name: String(r.campaign.name), status: String(r.campaign.status), objective: String(r.campaign.advertisingChannelType) }); }
        if (r.adGroup && !seen.has(`ag${r.adGroup.id}`)) { seen.add(`ag${r.adGroup.id}`); await upsertEntity({ platform: "google", level: "adset", externalId: String(r.adGroup.id), accountId: cid, campaignId: c, name: String(r.adGroup.name), status: r.adGroup.status ? String(r.adGroup.status) : null }); }
      }
      if (detail) {
        for (const e of detail.entities) if (!seen.has(`${e.level}${e.externalId}`)) { seen.add(`${e.level}${e.externalId}`); await upsertEntity(e); }
      }
      total += final.length;
    } catch (e) { failed.push(`${cid}: ${(e as Error).message}`); }
    if (failed.length) throw new Error(failed.join("; "));
    await markSync("google", true, total, [purchaseNote, detailNote].filter(Boolean).join("; ") || undefined);
  } catch (e) { await markSync("google", false, total, String(e)); throw e; }
  return total;
}

/**
 * Each ad (every campaign type that has ads: Search, Shopping, Display, Demand Gen...) and each Performance Max asset
 * group, by day, with purchases by day of purchase when `byPurchaseDay` (as the totals use), plus their names.
 * Purchases that can't be read at this level fall back to Google's default conversions for the detail rows only.
 */
async function googleDetail(c: G, cid: string, token: string, from: string, to: string, byPurchaseDay: boolean) {
  const m = "metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value, metrics.view_through_conversions";
  const pm = "metrics.conversions_by_conversion_date, metrics.conversions_value_by_conversion_date";
  const range = `segments.date BETWEEN '${from}' AND '${to}'`;
  const nullUnlessQuota = (e: unknown) => { if (e instanceof GoogleQuotaError) throw e; return null; };
  const ads = await search(c, cid, token, `SELECT segments.date, campaign.id, ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type,
    ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.status, ${m}
    FROM ad_group_ad WHERE ${range} AND campaign.advertising_channel_type != 'PERFORMANCE_MAX' AND metrics.impressions > 0`);
  // Asset groups: Google's own Performance Max example reads cost, clicks, impressions and conversions (no view-throughs).
  const groups = await search(c, cid, token, `SELECT segments.date, campaign.id, asset_group.id, asset_group.name, asset_group.status,
    metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value
    FROM asset_group WHERE ${range} AND campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND metrics.impressions > 0`).catch((e) => { if (e instanceof GoogleQuotaError) throw e; console.error("[google asset groups]", (e as Error).message); return [] as Awaited<ReturnType<typeof search>>; });
  const purchases = byPurchaseDay ? {
    ads: await search(c, cid, token, `SELECT segments.date, segments.conversion_action_category, campaign.id, ad_group.id, ad_group_ad.ad.id, ${pm}
      FROM ad_group_ad WHERE ${range} AND campaign.advertising_channel_type != 'PERFORMANCE_MAX' AND segments.conversion_action_category = 'PURCHASE'`).catch(nullUnlessQuota),
    groups: await search(c, cid, token, `SELECT segments.date, segments.conversion_action_category, campaign.id, asset_group.id, ${pm}
      FROM asset_group WHERE ${range} AND campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND segments.conversion_action_category = 'PURCHASE'`).catch(nullUnlessQuota),
  } : { ads: null, groups: null };
  const entities: Parameters<typeof upsertEntity>[0][] = [];
  const seen = new Set<string>();
  for (const r of ads) {
    const ad = (r.adGroupAd?.ad ?? {}) as Record<string, unknown>;
    const id = String(ad.id ?? "");
    if (!id || seen.has(`ad${id}`)) continue;
    seen.add(`ad${id}`);
    const urls = (ad.finalUrls as string[] | undefined) ?? [];
    entities.push({ platform: "google", level: "ad", externalId: id, accountId: cid, campaignId: String(r.campaign.id), adsetId: String(r.adGroup.id),
      name: adName(ad, String(r.adGroup.name ?? "")), status: r.adGroupAd?.status ? String(r.adGroupAd.status) : null, landingUrl: urls[0] ?? null, format: adFormat(String(ad.type ?? "")) });
  }
  for (const r of groups) {
    const id = String(r.assetGroup?.id ?? "");
    if (!id || seen.has(`ag${id}`)) continue;
    seen.add(`ag${id}`);
    entities.push({ platform: "google", level: "adset", externalId: id, accountId: cid, campaignId: String(r.campaign.id),
      name: String(r.assetGroup.name ?? `Asset group ${id}`), status: r.assetGroup.status ? String(r.assetGroup.status) : null, objective: "ASSET_GROUP" });
  }
  return { rows: detailRows(cid, ads, groups, purchases), entities };
}

/**
 * Purchases and their value per day of PURCHASE (not of click), for conversion actions in
 * Google's "Purchase" category, per ad group (Search/Shopping) or campaign (Performance Max).
 */
export async function googlePurchasesByConversionDate(c: G, cid: string, token: string, from: string, to: string) {
  const metrics = "metrics.conversions_by_conversion_date, metrics.conversions_value_by_conversion_date";
  const ag = await search(c, cid, token, `SELECT segments.date, segments.conversion_action_category, campaign.id, ad_group.id, ${metrics}
    FROM ad_group WHERE segments.date BETWEEN '${from}' AND '${to}' AND segments.conversion_action_category = 'PURCHASE'`);
  const pmax = await search(c, cid, token, `SELECT segments.date, segments.conversion_action_category, campaign.id, ${metrics}
    FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}' AND campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND segments.conversion_action_category = 'PURCHASE'`);
  const out: { date: string; campaignId: string; adsetId: string | null; purchases: number; value: number }[] = [];
  for (const [list, withAg] of [[ag, true], [pmax, false]] as const) {
    for (const r of list) {
      if (String(r.segments.conversionActionCategory) !== "PURCHASE" || !num(r.metrics.conversionsByConversionDate)) continue;
      out.push({ date: String(r.segments.date), campaignId: String(r.campaign.id), adsetId: withAg ? String(r.adGroup.id) : null,
        purchases: num(r.metrics.conversionsByConversionDate), value: num(r.metrics.conversionsValueByConversionDate) });
    }
  }
  return out;
}

/**
 * Diagnostic: the account's Purchase-category conversion actions (which ones count in
 * "Conversions") and each action's purchases in the synced range. Stored in Setting
 * google_purchase_actions so the data checks can tell one purchase tag from two.
 */
async function recordPurchaseActions(c: G, cid: string, token: string, from: string, to: string) {
  const actions = await search(c, cid, token, `SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.type,
    conversion_action.primary_for_goal, conversion_action.include_in_conversions_metric, conversion_action.counting_type,
    conversion_action.attribution_model_settings.attribution_model, conversion_action.click_through_lookback_window_days
    FROM conversion_action WHERE conversion_action.category = 'PURCHASE'`);
  const byAction = await search(c, cid, token, `SELECT segments.conversion_action, segments.conversion_action_name, segments.conversion_action_category,
    metrics.conversions_by_conversion_date, metrics.all_conversions_by_conversion_date, metrics.conversions, metrics.all_conversions
    FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}' AND segments.conversion_action_category = 'PURCHASE'`);
  const value = {
    checkedAt: new Date().toISOString(), account: cid, from, to,
    actions: actions.map((r) => {
      const a = r.conversionAction as Record<string, unknown>;
      return { id: String(a.id), name: String(a.name), status: String(a.status), type: String(a.type), primary: Boolean(a.primaryForGoal),
        inConversions: Boolean(a.includeInConversionsMetric), counting: String(a.countingType),
        model: String((a.attributionModelSettings as Record<string, unknown> | undefined)?.attributionModel ?? ""), clickDays: num(a.clickThroughLookbackWindowDays) };
    }),
    byAction: byAction.map((r) => ({ action: String(r.segments.conversionAction), name: String(r.segments.conversionActionName),
      byPurchaseDay: num(r.metrics.conversionsByConversionDate), allByPurchaseDay: num(r.metrics.allConversionsByConversionDate),
      byClickDay: num(r.metrics.conversions), allByClickDay: num(r.metrics.allConversions) })),
  };
  await prisma.setting.upsert({ where: { key: `google_purchase_actions_${cid}` }, create: { key: `google_purchase_actions_${cid}`, value }, update: { value } });
}

/** Spend per hour for one ad account (Google's hours in the account's time zone, turned into store hours). */
const googleTz = new Map<string, string>();

async function googleHourlyAccount(c: G, cid: string, token: string, from: string, to: string) {
  let tz = googleTz.get(cid);
  if (!tz) {
    const [row] = await search(c, cid, token, "SELECT customer.time_zone FROM customer");
    tz = row?.customer?.timeZone ? String(row.customer.timeZone) : STORE_TZ;
    googleTz.set(cid, tz);
  }
  const { since, until } = accountDays(from, to, tz, STORE_TZ);
  const rows = await search(c, cid, token, `SELECT segments.date, segments.hour, metrics.cost_micros
    FROM customer WHERE segments.date BETWEEN '${since}' AND '${until}' AND metrics.cost_micros > 0`);
  const hours = rows.map((r) => ({
    ...toStoreHour(String(r.segments.date), num(r.segments.hour), tz, STORE_TZ),
    spend: num(r.metrics.costMicros) / 1e6,
  }));
  return replaceHourly("google", cid, from, to, hours);
}

/** Hourly spend only, for every connected Google Ads account (used to load past days once). */
export async function syncGoogleHourly(from: string, to: string) {
  const c = await googleCreds();
  if (!c.customerIds.length || !c.refreshToken) return 0;
  const token = await googleAccessToken(c);
  let n = 0;
  for (const cid of c.customerIds) n += await googleHourlyAccount(c, cid, token, from, to);
  return n;
}
