// What Meta, Google and Klaviyo themselves report back about the data our tracking gave them.
// Read-only: nothing here sends or changes anything in any platform. Runs hourly; the result is
// kept in Setting "tracking_lift" and shown on the "What tracking added" page.
//
//  - Meta: each customer-list audience's matched size, as Meta estimates it (a range).
//  - Google: each Customer Match list's size on Search and Display and its match rate, and what
//    Google's Data Manager says about each batch of purchases we sent (accepted, errors).
//  - Klaviyo: per day, how many of our "Visited Site" events Klaviyo holds, and on how many of
//    those visits Klaviyo's own site script ("Active on Site") saw the same shopper that day.
import { prisma } from "../db";
import { metaCreds } from "../connect/creds";
import { getConfig } from "../adsignals/config";
import { DM, dmErrorText, gaql, googleSession } from "../adsignals/google";
import { k } from "../integrations/klaviyo";
import { VISIT_METRIC } from "../integrations/klaviyo-visits";
import { dayKey, STORE_TZ } from "../tz";

export const LIFT_KEY = "tracking_lift";
export const REQUESTS_KEY = "google_purchase_requests";
const META_V = process.env.META_API_VERSION || "v26.0";
const KLAVIYO_DAYS = 30;

export type MetaAudienceLift = { id: string; account: string; segment: string; sent: number; low: number | null; high: number | null; status: string | null; error?: string };
export type GoogleListLift = { id: string; account: string; segment: string; sent: number; search: number | null; display: number | null; matchRate: number | null; status: string | null; error?: string };
export type GoogleBatch = { requestId: string; at: string; sent: number; status: string | null; records: number | null; errors: { reason: string; count: number }[]; warnings: { reason: string; count: number }[]; error?: string };
export type KlaviyoDay = { day: string; sent: number; inKlaviyo: number; klaviyoAlsoSaw: number; klaviyoSiteProfiles: number };
export type Lift = {
  at: string;
  meta: MetaAudienceLift[];
  google: GoogleListLift[];
  googleBatches: GoogleBatch[];
  googleUploadSummary?: { successful: number; failed: number; pending: number; status: string | null } | { error: string };
  klaviyo?: { days: KlaviyoDay[]; siteMetric: string | null } | { error: string };
  errors: string[];
};

export async function getLift(): Promise<Lift | null> {
  return ((await prisma.setting.findUnique({ where: { key: LIFT_KEY } }))?.value ?? null) as Lift | null;
}

/** Called by the ad signals job after a purchase batch goes to Google, so its result can be read back later. */
export async function rememberGoogleRequests(ids: { requestId: string; sent: number }[]) {
  if (!ids.length) return;
  const cur = ((await prisma.setting.findUnique({ where: { key: REQUESTS_KEY } }))?.value ?? []) as { requestId: string; at: string; sent: number }[];
  const next = [...ids.map((x) => ({ ...x, at: new Date().toISOString() })), ...cur].slice(0, 200);
  await prisma.setting.upsert({ where: { key: REQUESTS_KEY }, create: { key: REQUESTS_KEY, value: next }, update: { value: next } });
}

async function metaLift(errors: string[]): Promise<MetaAudienceLift[]> {
  const rows = await prisma.adAudience.findMany({ where: { platform: "meta", externalId: { not: null } }, orderBy: { id: "asc" } });
  if (!rows.length) return [];
  const c = await metaCreds();
  if (!c.token) { errors.push("Meta is not connected"); return []; }
  const out: MetaAudienceLift[] = [];
  for (const r of rows) {
    const base = { id: r.externalId!, account: r.accountId, segment: r.segment, sent: r.size };
    try {
      const q = new URLSearchParams({ fields: "approximate_count_lower_bound,approximate_count_upper_bound,operation_status", access_token: c.token });
      const j = await (await fetch(`https://graph.facebook.com/${META_V}/${r.externalId}?${q}`)).json();
      if (j.error) throw new Error(j.error.message ?? "error");
      const lo = Number(j.approximate_count_lower_bound), hi = Number(j.approximate_count_upper_bound);
      out.push({ ...base, low: lo >= 0 ? lo : null, high: hi >= 0 ? hi : null, status: j.operation_status?.description ?? null });
    } catch (e) { out.push({ ...base, low: null, high: null, status: null, error: `Meta: ${(e as Error).message}`.slice(0, 300) }); }
  }
  return out;
}

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));

async function googleLift(errors: string[]) {
  const lists: GoogleListLift[] = [];
  const batches: GoogleBatch[] = [];
  let summary: Lift["googleUploadSummary"];
  const rows = await prisma.adAudience.findMany({ where: { platform: "google", externalId: { not: null } }, orderBy: { id: "asc" } });
  const reqs = ((await prisma.setting.findUnique({ where: { key: REQUESTS_KEY } }))?.value ?? []) as { requestId: string; at: string; sent: number }[];
  if (!rows.length && !reqs.length) return { lists, batches, summary };
  let s: Awaited<ReturnType<typeof googleSession>>;
  try { s = await googleSession(); } catch (e) { errors.push((e as Error).message); return { lists, batches, summary }; }
  const { c, token } = s;

  for (const cid of [...new Set(rows.map((r) => r.accountId))]) {
    const mine = rows.filter((r) => r.accountId === cid);
    const ids = mine.map((r) => r.externalId).join(",");
    const fields = ["user_list.id", "user_list.size_for_search", "user_list.size_for_display", "user_list.match_rate_percentage", "user_list.membership_status"];
    let got: Record<string, Record<string, unknown>>[] = [];
    let err: string | undefined;
    try { got = await gaql(c, token, cid, `SELECT ${fields.join(", ")} FROM user_list WHERE user_list.id IN (${ids})`); }
    catch (e) {
      // Older API versions lack match_rate_percentage: try without it before giving up.
      try { got = await gaql(c, token, cid, `SELECT ${fields.filter((f) => !f.includes("match_rate")).join(", ")} FROM user_list WHERE user_list.id IN (${ids})`); }
      catch { err = (e as Error).message.slice(0, 300); }
    }
    const by = new Map(got.map((g) => [String((g.userList as Record<string, unknown>).id), g.userList as Record<string, unknown>]));
    for (const r of mine) {
      const u = by.get(r.externalId!);
      lists.push({ id: r.externalId!, account: cid, segment: r.segment, sent: r.size, search: num(u?.sizeForSearch), display: num(u?.sizeForDisplay), matchRate: num(u?.matchRatePercentage),
        status: u?.membershipStatus ? String(u.membershipStatus) : null, ...(err || !u ? { error: err ?? "Google did not return this list" } : {}) });
    }
  }

  // Each purchase batch's result, from Google's Data Manager (kept by Google for a limited time).
  for (const q of reqs.slice(0, 60)) {
    const base: GoogleBatch = { requestId: q.requestId, at: q.at, sent: q.sent, status: null, records: null, errors: [], warnings: [] };
    try {
      const r = await fetch(`${DM}/requestStatus:retrieve?requestId=${encodeURIComponent(q.requestId)}`, { headers: { authorization: `Bearer ${token}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) throw new Error(dmErrorText(j.error ?? j));
      const d = (j.requestStatusPerDestination ?? [])[0] ?? {};
      const counts = (x: { reason?: string; recordCount?: string | number }[] | undefined) => (x ?? []).map((e) => ({ reason: String(e.reason ?? "unknown"), count: Number(e.recordCount ?? 0) }));
      batches.push({ ...base, status: d.requestStatus ?? null, records: num(d.eventsIngestionStatus?.recordCount), errors: counts(d.errorInfo?.errorCounts), warnings: counts(d.warningInfo?.warningCounts) });
    } catch (e) { batches.push({ ...base, error: (e as Error).message.slice(0, 300) }); }
  }

  // Google Ads' own upload diagnostics for the purchase action (may not cover Data Manager uploads; kept for comparison).
  const action = (await getConfig()).googleAction;
  if (action && c.customerIds[0]) {
    try {
      const g = await gaql(c, token, c.customerIds[0], `SELECT offline_conversion_upload_conversion_action_summary.successful_event_count, offline_conversion_upload_conversion_action_summary.pending_event_count,
        offline_conversion_upload_conversion_action_summary.total_event_count, offline_conversion_upload_conversion_action_summary.status
        FROM offline_conversion_upload_conversion_action_summary WHERE offline_conversion_upload_conversion_action_summary.conversion_action_id = ${Number(action)}`);
      const x = (g[0]?.offlineConversionUploadConversionActionSummary ?? {}) as Record<string, unknown>;
      const ok = Number(x.successfulEventCount ?? 0), total = Number(x.totalEventCount ?? 0), pending = Number(x.pendingEventCount ?? 0);
      summary = { successful: ok, pending, failed: Math.max(0, total - ok - pending), status: x.status ? String(x.status) : null };
    } catch (e) { summary = { error: (e as Error).message.slice(0, 300) }; }
  }
  return { lists, batches, summary };
}

type KEvent = { attributes: { datetime: string }; relationships?: { profile?: { data?: { id: string } } } };

async function klaviyoEvents(metricId: string, since: Date, max = 20_000) {
  const out: { profile: string; day: string }[] = [];
  let next: string | null = `/events/?${new URLSearchParams({ filter: `and(equals(metric_id,"${metricId}"),greater-or-equal(datetime,${since.toISOString().slice(0, 19)}))`, "fields[event]": "datetime", "page[size]": "200" })}`;
  while (next && out.length < max) {
    const j: { data: KEvent[]; links?: { next?: string | null } } = await k(next);
    for (const e of j.data) { const p = e.relationships?.profile?.data?.id; if (p) out.push({ profile: p, day: dayKey(new Date(e.attributes.datetime)) }); }
    next = j.links?.next ?? null;
  }
  return out;
}

async function klaviyoLift(): Promise<Lift["klaviyo"]> {
  const sent = await prisma.$queryRaw<{ day: string; profile: string }[]>`
    SELECT to_char((s."startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM-DD') AS day, kp.id AS profile
      FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId" JOIN "Person" p ON p.id = v."personId"
      JOIN LATERAL (SELECT k.id FROM "KlaviyoProfile" k WHERE k."emailHash" = p."emailHash" ORDER BY k."updatedAt" DESC LIMIT 1) kp ON true
     WHERE s."klaviyoAt" IS NOT NULL AND s."startedAt" >= now() - ${`${KLAVIYO_DAYS} days`}::interval`;
  if (!sent.length) return { days: [], siteMetric: null };
  const metrics: { data: { id: string; attributes: { name: string } }[] } = await k("/metrics/?fields[metric]=name");
  const ours = metrics.data.find((m) => m.attributes.name === VISIT_METRIC)?.id;
  const site = metrics.data.find((m) => m.attributes.name === "Active on Site")?.id ?? null;
  const since = new Date(Date.now() - KLAVIYO_DAYS * 86_400_000);
  const theirsOurs = ours ? await klaviyoEvents(ours, since) : [];
  const theirsSite = site ? await klaviyoEvents(site, since) : [];
  const has = (list: { profile: string; day: string }[]) => { const m = new Map<string, number>(); for (const e of list) m.set(`${e.profile}|${e.day}`, (m.get(`${e.profile}|${e.day}`) ?? 0) + 1); return m; };
  const inK = has(theirsOurs), sawK = has(theirsSite);
  const days = new Map<string, KlaviyoDay>();
  const used = new Map<string, number>();
  for (const s of sent) {
    const d = days.get(s.day) ?? { day: s.day, sent: 0, inKlaviyo: 0, klaviyoAlsoSaw: 0, klaviyoSiteProfiles: 0 };
    const key = `${s.profile}|${s.day}`;
    d.sent++;
    // Count a visit as "in Klaviyo" only while Klaviyo holds as many Visited Site events for that shopper and day.
    const n = (used.get(key) ?? 0) + 1; used.set(key, n);
    if ((inK.get(key) ?? 0) >= n) d.inKlaviyo++;
    if (sawK.has(key)) d.klaviyoAlsoSaw++;
    days.set(s.day, d);
  }
  const siteProfiles = new Map<string, Set<string>>();
  for (const e of theirsSite) { const set = siteProfiles.get(e.day) ?? new Set<string>(); set.add(e.profile); siteProfiles.set(e.day, set); }
  for (const d of days.values()) d.klaviyoSiteProfiles = siteProfiles.get(d.day)?.size ?? 0;
  return { days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)), siteMetric: site };
}

export async function refreshLift(): Promise<Lift> {
  const errors: string[] = [];
  const meta = await metaLift(errors).catch((e) => { errors.push(`Meta: ${(e as Error).message}`); return []; });
  const g = await googleLift(errors).catch((e) => { errors.push(`Google: ${(e as Error).message}`); return { lists: [], batches: [], summary: undefined }; });
  const klaviyo = await klaviyoLift().catch((e) => ({ error: (e as Error).message.slice(0, 300) }));
  const value: Lift = { at: new Date().toISOString(), meta, google: g.lists, googleBatches: g.batches, googleUploadSummary: g.summary, klaviyo, errors };
  await prisma.setting.upsert({ where: { key: LIFT_KEY }, create: { key: LIFT_KEY, value: value as object }, update: { value: value as object } });
  return value;
}
