// What Google visitors searched: reads the three Google sources that lib/site/search-match.ts
// matches to visits. Each part runs on its own, so one that is not set up (or fails) does not stop
// the others:
//  - Google Ads (already connected): every click of the day by gclid (click_view, one day per query,
//    90 days back at most) and the search terms report (search_term_view; campaign_search_term_view
//    for Performance Max).
//  - Google Analytics: "Session Google Ads query" per minute, landing page, device and country.
//  - Search Console: searches per landing page, day and device, for free Google visits.
// The last two need the Google sign-in to include their permissions (Connections page, Google, Connect).
import { googleCreds } from "../connect/creds";
import { getConn, saveConn } from "../connect/store";
import { prisma } from "../db";
import { addDayKey, STORE_TZ, todayKey } from "../tz";
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { googleAccessToken, search } from "./google";
import { normPath } from "../site/search-match";

export const GA_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

type G = Awaited<ReturnType<typeof googleCreds>>;
type Part = { ok: boolean; rows?: number; note?: string };
export type SearchSyncResult = { ads: Part; analytics: Part; console: Part };

/** Which permissions the saved Google sign-in has (Google's token info lists them). */
async function grantedScopes(token: string): Promise<string[]> {
  const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
  const j = await r.json().catch(() => ({}));
  return typeof j.scope === "string" ? j.scope.split(" ") : [];
}

const gaqlDay = (d: string) => `'${d}'`;
const str = (v: unknown) => (v == null ? "" : String(v));

// ── Google Ads ──

async function adsPart(c: G, token: string, from: string, to: string): Promise<Part> {
  let rows = 0;
  const notes: string[] = [];
  for (const cid of c.customerIds) {
    // Clicks, one day per request (Google's rule for click_view).
    for (let d = from; d <= to; d = addDayKey(d, 1)) {
      if (d < addDayKey(todayKey(), -89)) continue;
      const res = await search(c, cid, token, `SELECT click_view.gclid, click_view.ad_group_ad, click_view.keyword_info.text, click_view.keyword_info.match_type, campaign.id, ad_group.id, segments.device, segments.ad_network_type
        FROM click_view WHERE segments.date = ${gaqlDay(d)}`);
      const data = res.filter((r) => r.clickView?.gclid).map((r) => ({
        gclid: str(r.clickView.gclid), accountId: cid, date: d, campaignId: str(r.campaign?.id),
        adGroupId: r.adGroup?.id ? str(r.adGroup.id) : null,
        // "customers/1/adGroupAds/<ad group id>~<ad id>"
        adId: /~(\d+)$/.exec(str(r.clickView.adGroupAd))?.[1] ?? null,
        keyword: (r.clickView.keywordInfo as { text?: string } | undefined)?.text ?? null,
        matchType: (r.clickView.keywordInfo as { matchType?: string } | undefined)?.matchType ?? null,
        device: r.segments?.device ? str(r.segments.device) : null, network: r.segments?.adNetworkType ? str(r.segments.adNetworkType) : null,
      }));
      for (let i = 0; i < data.length; i += 500) {
        const part = data.slice(i, i + 500);
        await prisma.$transaction([
          prisma.googleAdClick.deleteMany({ where: { gclid: { in: part.map((x) => x.gclid) } } }),
          prisma.googleAdClick.createMany({ data: part }),
        ]);
      }
      rows += data.length;
    }
    // Search terms for the whole range. Device first; if Google refuses that combination, without it.
    const range = `segments.date BETWEEN ${gaqlDay(from)} AND ${gaqlDay(to)} AND metrics.clicks > 0`;
    const tryBoth = async (withDevice: string, without: string) => {
      try { return { rows: await search(c, cid, token, withDevice), device: true }; }
      catch (e) { notes.push(`device split refused: ${(e as Error).message.slice(0, 120)}`); return { rows: await search(c, cid, token, without), device: false }; }
    };
    const terms: { accountId: string; date: string; level: string; campaignId: string; adGroupId: string; keyword: string; device: string; term: string; clicks: number; impressions: number }[] = [];
    const ag = await tryBoth(
      `SELECT search_term_view.search_term, segments.date, segments.device, campaign.id, ad_group.id, metrics.clicks, metrics.impressions FROM search_term_view WHERE ${range}`,
      `SELECT search_term_view.search_term, segments.date, campaign.id, ad_group.id, metrics.clicks, metrics.impressions FROM search_term_view WHERE ${range}`);
    for (const r of ag.rows) terms.push({ accountId: cid, date: str(r.segments.date), level: "adgroup", campaignId: str(r.campaign.id), adGroupId: str(r.adGroup?.id), keyword: "", device: ag.device ? str(r.segments.device) : "", term: str(r.searchTermView?.searchTerm), clicks: Number(r.metrics.clicks) || 0, impressions: Number(r.metrics.impressions) || 0 });
    try {
      const kw = await tryBoth(
        `SELECT search_term_view.search_term, segments.date, segments.device, segments.keyword.info.text, campaign.id, ad_group.id, metrics.clicks FROM search_term_view WHERE ${range}`,
        `SELECT search_term_view.search_term, segments.date, segments.keyword.info.text, campaign.id, ad_group.id, metrics.clicks FROM search_term_view WHERE ${range}`);
      for (const r of kw.rows) {
        const k = (r.segments.keyword as { info?: { text?: string } } | undefined)?.info?.text;
        if (k) terms.push({ accountId: cid, date: str(r.segments.date), level: "keyword", campaignId: str(r.campaign.id), adGroupId: str(r.adGroup?.id), keyword: k, device: kw.device ? str(r.segments.device) : "", term: str(r.searchTermView?.searchTerm), clicks: Number(r.metrics.clicks) || 0, impressions: 0 });
      }
    } catch (e) { notes.push(`keyword split: ${(e as Error).message.slice(0, 120)}`); }
    try {
      const pm = await tryBoth(
        `SELECT campaign_search_term_view.search_term, segments.date, segments.device, campaign.id, metrics.clicks, metrics.impressions FROM campaign_search_term_view WHERE ${range} AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'`,
        `SELECT campaign_search_term_view.search_term, segments.date, campaign.id, metrics.clicks, metrics.impressions FROM campaign_search_term_view WHERE ${range} AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'`);
      for (const r of pm.rows) terms.push({ accountId: cid, date: str(r.segments.date), level: "pmax", campaignId: str(r.campaign.id), adGroupId: "", keyword: "", device: pm.device ? str(r.segments.device) : "", term: str(r.campaignSearchTermView?.searchTerm), clicks: Number(r.metrics.clicks) || 0, impressions: Number(r.metrics.impressions) || 0 });
    } catch (e) { notes.push(`Performance Max search terms: ${(e as Error).message.slice(0, 160)}`); }
    await prisma.$transaction([
      prisma.googleSearchTerm.deleteMany({ where: { accountId: cid, date: { gte: from, lte: to } } }),
      prisma.googleSearchTerm.createMany({ data: terms.filter((t) => t.term) }),
    ]);
    rows += terms.length;
  }
  return { ok: true, rows, note: notes.length ? notes.join("; ") : undefined };
}

// ── Google Analytics ──

const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";
const DATA = "https://analyticsdata.googleapis.com/v1beta";
async function gjson(url: string, token: string, body?: unknown) {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`${r.status} ${j.error?.message ?? ""}`.trim());
  return j;
}

/** The store's Google Analytics property (the one whose web stream is syruvia.com) and its time zone, remembered after the first look. */
async function gaProperty(token: string): Promise<{ id: string; tz: string }> {
  const conn = await getConn("google");
  const m = conn.meta as { gaProperty?: string; gaTz?: string };
  const fixed = process.env.GA4_PROPERTY_ID;
  if (fixed) return { id: fixed, tz: m.gaTz || STORE_TZ };
  if (m.gaProperty) return { id: m.gaProperty, tz: m.gaTz || STORE_TZ };
  const sums = await gjson(`${ADMIN}/accountSummaries?pageSize=200`, token);
  const props: { property: string; displayName?: string }[] = (sums.accountSummaries ?? []).flatMap((a: { propertySummaries?: { property: string; displayName?: string }[] }) => a.propertySummaries ?? []);
  if (!props.length) throw new Error("this Google sign-in can't see any Google Analytics property");
  let pick: string | null = null;
  for (const p of props) {
    const ds = await gjson(`${ADMIN}/${p.property}/dataStreams`, token).catch(() => ({ dataStreams: [] }));
    if ((ds.dataStreams ?? []).some((s: { webStreamData?: { defaultUri?: string } }) => /syruvia\.com/i.test(s.webStreamData?.defaultUri ?? ""))) { pick = p.property; break; }
  }
  pick ??= (props.find((p) => /syruvia/i.test(p.displayName ?? "")) ?? props[0]).property;
  const info = await gjson(`${ADMIN}/${pick}`, token).catch(() => ({}));
  const id = pick.replace("properties/", ""), tz = info.timeZone || STORE_TZ;
  await saveConn("google", { meta: { gaProperty: id, gaTz: tz } });
  return { id, tz };
}

/** "202612171405" in the property's zone → the instant. */
export function gaMinute(s: string, tz: string): Date {
  const [y, mo, d, h, mi] = [s.slice(0, 4), s.slice(4, 6), s.slice(6, 8), s.slice(8, 10), s.slice(10, 12)].map(Number);
  return new Date(new TZDate(y, mo - 1, d, h, mi, 0, tz).getTime());
}

async function analyticsPart(token: string, from: string, to: string): Promise<Part> {
  const { id, tz } = await gaProperty(token);
  const data: { at: Date; page: string; device: string; country: string; query: string; campaign: string; sessions: number }[] = [];
  for (let offset = 0; offset < 500_000; offset += 100_000) {
    const j = await gjson(`${DATA}/properties/${id}:runReport`, token, {
      dateRanges: [{ startDate: from, endDate: to }],
      dimensions: ["dateHourMinute", "landingPage", "deviceCategory", "countryId", "sessionGoogleAdsQuery", "sessionCampaignId"].map((name) => ({ name })),
      metrics: [{ name: "sessions" }],
      dimensionFilter: { notExpression: { filter: { fieldName: "sessionGoogleAdsQuery", inListFilter: { values: ["(not set)", "", "(other)"] } } } },
      limit: 100_000, offset, keepEmptyRows: false,
    });
    for (const r of j.rows ?? []) {
      const [dhm, page, device, country, query, campaign] = r.dimensionValues.map((v: { value: string }) => v.value);
      if (!/^\d{12}$/.test(dhm) || !query) continue;
      data.push({ at: gaMinute(dhm, tz), page: normPath(page), device: device.toLowerCase(), country: country === "(not set)" ? "" : country, query, campaign: campaign === "(not set)" ? "" : campaign, sessions: Number(r.metricValues[0].value) || 0 });
    }
    if ((j.rows ?? []).length < 100_000) break;
  }
  const lo = gaMinute(`${from.replace(/-/g, "")}0000`, tz), hi = gaMinute(`${addDayKey(to, 1).replace(/-/g, "")}0000`, tz);
  await prisma.$transaction([
    prisma.gaAdQuery.deleteMany({ where: { at: { gte: lo, lt: hi } } }),
    prisma.gaAdQuery.createMany({ data }),
  ]);
  return { ok: true, rows: data.length };
}

// ── Search Console ──

const GSC = "https://searchconsole.googleapis.com/webmasters/v3";
async function gscSite(token: string): Promise<string> {
  const m = (await getConn("google")).meta as { gscSite?: string };
  if (process.env.GSC_SITE) return process.env.GSC_SITE;
  if (m.gscSite) return m.gscSite;
  const j = await gjson(`${GSC}/sites`, token);
  const sites: { siteUrl: string; permissionLevel: string }[] = (j.siteEntry ?? []).filter((s: { permissionLevel: string }) => s.permissionLevel !== "siteUnverifiedUser");
  const pick = sites.find((s) => s.siteUrl === "sc-domain:syruvia.com") ?? sites.find((s) => /^https?:\/\/(www\.)?syruvia\.com\/?$/.test(s.siteUrl));
  if (!pick) throw new Error(`syruvia.com is not in Search Console for this Google account (sees: ${sites.map((s) => s.siteUrl).join(", ") || "none"})`);
  await saveConn("google", { meta: { gscSite: pick.siteUrl } });
  return pick.siteUrl;
}

async function consolePart(token: string, from: string, to: string): Promise<Part> {
  const site = await gscSite(token);
  const url = `${GSC}/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const read = async (dimensions: string[], dataState = "all", start = from) => {
    const out: { keys: string[]; clicks: number; impressions: number; position?: number }[] = [];
    for (let startRow = 0; startRow < 250_000; startRow += 25_000) {
      const j = await gjson(url, token, { startDate: start, endDate: to, dimensions, type: "web", dataState, rowLimit: 25_000, startRow });
      out.push(...(j.rows ?? []));
      if ((j.rows ?? []).length < 25_000) break;
    }
    return out;
  };
  const path = (u: string) => { try { return normPath(new URL(u).pathname); } catch { return normPath(u); } };
  const [withQuery, totals] = await Promise.all([read(["date", "page", "device", "query"]), read(["date", "page", "device"])]);
  const data = [
    ...withQuery.map((r) => ({ date: r.keys[0], page: path(r.keys[1]), device: r.keys[2], query: r.keys[3], clicks: Math.round(r.clicks), impressions: Math.round(r.impressions), position: r.position ?? null })),
    ...totals.map((r) => ({ date: r.keys[0], page: path(r.keys[1]), device: r.keys[2], query: "", clicks: Math.round(r.clicks), impressions: Math.round(r.impressions), position: r.position ?? null })),
  ].filter((r) => r.clicks > 0);
  await prisma.$transaction([
    prisma.gscSearch.deleteMany({ where: { date: { gte: from, lte: to }, NOT: { date: { contains: "T" } } } }),
    prisma.gscSearch.createMany({ data }),
  ]);
  // By the hour, for the last 3 days: fresher (hours, not days, behind) and narrower, so more visits get
  // their exact search. Kept with date "YYYY-MM-DDTHH" (Pacific). Daily rows stay as the fallback.
  let hourly = 0, note: string | undefined;
  try {
    const start = addDayKey(to, -2);
    const [hq, ht] = await Promise.all([read(["hour", "page", "device", "query"], "hourly_all", start), read(["hour", "page", "device"], "hourly_all", start)]);
    // keys look like 2026-12-17T14:00:00-08:00; one without an offset is already Pacific
    const hk = (k: string) => (/(Z|[+-]\d\d:?\d\d)$/i.test(k) ? pacificHour(new Date(k)) : /^\d{4}-\d\d-\d\dT\d\d/.test(k) ? k.slice(0, 13) : "");
    const rows = [
      ...hq.map((r) => ({ date: hk(r.keys[0]), page: path(r.keys[1]), device: r.keys[2], query: r.keys[3], clicks: Math.round(r.clicks), impressions: Math.round(r.impressions), position: r.position ?? null })),
      ...ht.map((r) => ({ date: hk(r.keys[0]), page: path(r.keys[1]), device: r.keys[2], query: "", clicks: Math.round(r.clicks), impressions: Math.round(r.impressions), position: r.position ?? null })),
    ].filter((r) => r.clicks > 0 && r.date);
    await prisma.$transaction([
      prisma.gscSearch.deleteMany({ where: { date: { gte: `${start}T`, lte: `${to}T99`, contains: "T" } } }),
      prisma.gscSearch.createMany({ data: rows }),
    ]);
    hourly = rows.length;
  } catch (e) { note = `hourly: ${(e as Error).message.slice(0, 160)}`; }
  return { ok: true, rows: data.length + hourly, note };
}

/** "2026-12-17T14" in Pacific time (Search Console's clock); "" for a bad time. */
export function pacificHour(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  return format(new TZDate(d, "America/Los_Angeles"), "yyyy-MM-dd'T'HH");
}

type R = { from: string; to: string };
/** Read all three, each for its own days (store days; Search Console's are Pacific, so a day earlier is read too). */
export async function syncGoogleSearches(r: { ads: R; analytics: R; console: R }): Promise<SearchSyncResult> {
  const c = await googleCreds();
  const none = (note: string): Part => ({ ok: false, note });
  if (!c.refreshToken) return { ads: none("Google is not connected"), analytics: none("Google is not connected"), console: none("Google is not connected") };
  const token = await googleAccessToken(c);
  const scopes = await grantedScopes(token).catch(() => [] as string[]);
  const fail = (e: unknown): Part => ({ ok: false, note: String((e as Error).message ?? e).slice(0, 300) });
  const needSignIn = "needs the Google sign-in again (Connections page, Google, Connect) to allow it";
  const [ads, analytics, gsc] = await Promise.all([
    c.customerIds.length ? adsPart(c, token, r.ads.from, r.ads.to).catch(fail) : Promise.resolve(none("no Google Ads account picked")),
    scopes.includes(GA_SCOPE) ? analyticsPart(token, r.analytics.from, r.analytics.to).catch(fail) : Promise.resolve(none(`Google Analytics ${needSignIn}`)),
    scopes.includes(GSC_SCOPE) ? consolePart(token, addDayKey(r.console.from, -1), r.console.to).catch(fail) : Promise.resolve(none(`Search Console ${needSignIn}`)),
  ]);
  const value = { at: new Date().toISOString(), ranges: r, ads, analytics, console: gsc };
  await prisma.setting.upsert({ where: { key: "google_searches" }, create: { key: "google_searches", value }, update: { value } }).catch(() => undefined);
  return { ads, analytics, console: gsc };
}
