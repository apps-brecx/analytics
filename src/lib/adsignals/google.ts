// Google: Customer Match lists and purchases, through Google's Data Manager API
// (Google stopped Customer Match uploads through the Google Ads API on 2026-04-01).
// The lists are created through Data Manager too (the Google Ads API refused them).
//
// Needs: the Data Manager API enabled in the Google Cloud project that owns our OAuth client,
// and the Google sign-in to include the datamanager permission (press Connect Google Ads again).
import { googleCreds } from "../connect/creds";
import { GOOGLE_ADS_BASE, googleAccessToken, googleAdsError, googleAdsFailure, googleHeaders } from "../integrations/google";
import { countGoogleOp } from "../integrations/google-quota";
import { AUDIENCE_NOTE, AUDIENCE_PREFIX } from "./config";

export const DM = "https://datamanager.googleapis.com/v1";
export const DM_SCOPE = "https://www.googleapis.com/auth/datamanager";
export const DM_AUDIENCE_BATCH = 10_000;
export const DM_EVENT_BATCH = 2_000;

export type GCreds = Awaited<ReturnType<typeof googleCreds>>;
export async function googleSession() {
  const c = await googleCreds();
  if (!c.refreshToken) throw new Error("Google Ads is not connected");
  return { c, token: await googleAccessToken(c) };
}

/** Which permissions the Google sign-in carries (to tell whether it can upload yet). */
export async function googleScopes(token: string): Promise<string[]> {
  const j = await (await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`)).json().catch(() => ({}));
  return String(j.scope ?? "").split(" ").filter(Boolean);
}

export async function gaql(c: GCreds, token: string, cid: string, query: string) {
  const out: Record<string, Record<string, unknown>>[] = [];
  let pageToken: string | undefined;
  await countGoogleOp(query);
  do {
    const r = await fetch(`${GOOGLE_ADS_BASE}/customers/${cid}/googleAds:search`, { method: "POST", headers: googleHeaders(c, token), body: JSON.stringify({ query, pageToken }) });
    const j = await r.json();
    if (j.error) throw await googleAdsFailure(j.error, googleAdsError(j.error) === j.error.message ? dmErrorText(j.error) : googleAdsError(j.error));
    out.push(...(j.results ?? []));
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}

/** Headers for Data Manager calls; login-account names the manager account when we sign in through one. */
function dmHeaders(c: GCreds, token: string, cid: string) {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    ...(c.loginCustomerId && c.loginCustomerId !== cid ? { "login-account": `accountTypes/GOOGLE_ADS/accounts/${c.loginCustomerId}` } : {}),
  };
}

/** Google's error text plus the reasons and fields it names (the top message alone is often just "invalid argument"). */
export function dmErrorText(e: unknown): string {
  const err = (e ?? {}) as { message?: string; details?: Record<string, unknown>[] };
  const bits: string[] = [];
  for (const d of err.details ?? []) {
    if (typeof d.reason === "string") bits.push(d.reason);
    for (const v of (d.fieldViolations as { field?: string; description?: string }[] | undefined) ?? []) bits.push([v.field, v.description].filter(Boolean).join(": "));
    for (const x of (d.errors as { message?: string; errorCode?: Record<string, string> }[] | undefined) ?? []) bits.push([Object.values(x.errorCode ?? {})[0], x.message].filter(Boolean).join(": "));
  }
  return [err.message || "unknown error", ...new Set(bits)].filter(Boolean).join(" | ").slice(0, 600);
}

/** The Customer Match list's id, creating it if it does not exist (Data Manager UserListService). */
export async function ensureUserList(c: GCreds, token: string, cid: string, name: string, existing?: string | null) {
  const parent = `${DM}/accountTypes/GOOGLE_ADS/accounts/${cid}/userLists`;
  const headers = dmHeaders(c, token, cid);
  if (existing) {
    const r = await fetch(`${parent}/${encodeURIComponent(existing)}`, { headers });
    if (r.ok) return { id: existing, created: false };
  }
  const displayName = AUDIENCE_PREFIX + name;
  // A list with this name may already exist (made earlier, id not saved): reuse it.
  const found = await fetch(`${parent}?pageSize=10&filter=${encodeURIComponent(`display_name = "${displayName.replace(/"/g, '\\"')}"`)}`, { headers });
  if (found.ok) {
    const j = await found.json().catch(() => ({}));
    const id = j.userLists?.[0]?.id;
    if (id) return { id: String(id), created: false };
  }
  const r = await fetch(parent, { method: "POST", headers, body: JSON.stringify({
    displayName,
    description: AUDIENCE_NOTE.slice(0, 250),
    ingestedUserListInfo: { contactIdInfo: { dataSourceType: "DATA_SOURCE_TYPE_FIRST_PARTY" }, uploadKeyTypes: ["CONTACT_ID"] },
  }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(friendlyDm(j.error ?? j) ?? `Google Data Manager (create list): ${dmErrorText(j.error ?? j)}`);
  const id = j.id ?? String(j.name ?? "").split("/").pop();
  if (!id) throw new Error("Google Data Manager: no list id came back");
  return { id: String(id), created: true };
}

function friendlyDm(e: unknown): string | null {
  const raw = JSON.stringify(e ?? {});
  if (/SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(raw)) return "Google: the sign-in has no upload permission yet. Press Connect Google Ads again on the Connections page.";
  if (/SERVICE_DISABLED|has not been used in project|is disabled/i.test(raw)) return "Google: the Data Manager API is not switched on in the Google Cloud project yet.";
  return null;
}

export function destination(c: GCreds, cid: string, productDestinationId: string) {
  return {
    operatingAccount: { accountType: "GOOGLE_ADS", accountId: cid },
    ...(c.loginCustomerId && c.loginCustomerId !== cid ? { loginAccount: { accountType: "GOOGLE_ADS", accountId: c.loginCustomerId } } : {}),
    productDestinationId,
  };
}

/** Body for audienceMembers:ingest / :remove. Consent is "granted" only because members are US store customers who did not opt out (see segments.ts). */
export function audienceBody(c: GCreds, cid: string, listId: string, hashes: string[], kind: "ingest" | "remove") {
  return {
    destinations: [destination(c, cid, listId)],
    audienceMembers: hashes.map((h) => ({ userData: { userIdentifiers: [{ emailAddress: h }] } })),
    encoding: "HEX",
    ...(kind === "ingest" ? { consent: { adUserData: "CONSENT_GRANTED", adPersonalization: "CONSENT_GRANTED" }, termsOfService: { customerMatchTermsOfServiceStatus: "ACCEPTED" } } : {}),
  };
}

async function dm(c: GCreds, cid: string, path: string, token: string, body: unknown) {
  const r = await fetch(`${DM}/${path}`, { method: "POST", headers: dmHeaders(c, token, cid), body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(friendlyDm(j.error ?? j) ?? `Google Data Manager: ${dmErrorText(j.error ?? j)}`);
  return j as { requestId?: string };
}

export async function googleAudienceChange(c: GCreds, token: string, cid: string, listId: string, hashes: string[], kind: "ingest" | "remove") {
  for (let i = 0; i < hashes.length; i += DM_AUDIENCE_BATCH) await dm(c, cid, `audienceMembers:${kind}`, token, audienceBody(c, cid, listId, hashes.slice(i, i + DM_AUDIENCE_BATCH), kind));
}

export type Purchase = { transactionId: string; at: Date; value: number; emailHash: string | null; gclid: string | null };

/** Body for events:ingest: purchases joined to the tag's own purchase conversion by transaction id. */
export function purchaseBody(c: GCreds, cid: string, actionId: string, rows: Purchase[]) {
  return {
    destinations: [destination(c, cid, actionId)],
    encoding: "HEX",
    events: rows.map((p) => ({
      transactionId: p.transactionId,
      eventTimestamp: p.at.toISOString(),
      eventSource: "WEB",
      conversionValue: Math.round(p.value * 100) / 100,
      currency: "USD",
      consent: { adUserData: "CONSENT_GRANTED", adPersonalization: "CONSENT_GRANTED" },
      ...(p.emailHash ? { userData: { userIdentifiers: [{ emailAddress: p.emailHash }] } } : {}),
      ...(p.gclid ? { adIdentifiers: { gclid: p.gclid } } : {}),
    })),
  };
}

/** Sends the purchases; returns Google's request id per batch so the result can be read back (lib/lift/platforms.ts). */
export async function googleSendPurchases(c: GCreds, token: string, cid: string, actionId: string, rows: Purchase[]) {
  const ids: { requestId: string; sent: number }[] = [];
  for (let i = 0; i < rows.length; i += DM_EVENT_BATCH) {
    const batch = rows.slice(i, i + DM_EVENT_BATCH);
    const j = await dm(c, cid, "events:ingest", token, purchaseBody(c, cid, actionId, batch));
    if (j.requestId) ids.push({ requestId: j.requestId, sent: batch.length });
  }
  return ids;
}
