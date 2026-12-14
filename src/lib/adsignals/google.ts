// Google: Customer Match lists and purchases, through Google's Data Manager API
// (Google stopped Customer Match uploads through the Google Ads API on 2026-04-01).
// The list itself is created with the Google Ads API (no upload involved).
//
// Needs: the Data Manager API enabled in the Google Cloud project that owns our OAuth client,
// and the Google sign-in to include the datamanager permission (press Connect Google Ads again).
import { googleCreds } from "../connect/creds";
import { GOOGLE_ADS_BASE, googleAccessToken, googleAdsError, googleHeaders } from "../integrations/google";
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
  do {
    const r = await fetch(`${GOOGLE_ADS_BASE}/customers/${cid}/googleAds:search`, { method: "POST", headers: googleHeaders(c, token), body: JSON.stringify({ query, pageToken }) });
    const j = await r.json();
    if (j.error) throw new Error(`Google Ads: ${googleAdsError(j.error)}`);
    out.push(...(j.results ?? []));
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out;
}

/** The Customer Match list's id, creating it if it does not exist. */
export async function ensureUserList(c: GCreds, token: string, cid: string, name: string, existing?: string | null) {
  if (existing) {
    const rows = await gaql(c, token, cid, `SELECT user_list.id FROM user_list WHERE user_list.id = ${Number(existing)}`);
    if (rows.length) return { id: existing, created: false };
  }
  const r = await fetch(`${GOOGLE_ADS_BASE}/customers/${cid}/userLists:mutate`, { method: "POST", headers: googleHeaders(c, token),
    body: JSON.stringify({ operations: [{ create: { name: AUDIENCE_PREFIX + name, description: AUDIENCE_NOTE.slice(0, 250), membershipLifeSpan: "10000",
      crmBasedUserList: { uploadKeyType: "CONTACT_INFO", dataSourceType: "FIRST_PARTY" } } }] }) });
  const j = await r.json();
  if (j.error) throw new Error(`Google Ads: ${googleAdsError(j.error)}`);
  const id = String(j.results?.[0]?.resourceName ?? "").split("/").pop();
  if (!id) throw new Error("Google Ads: no list id came back");
  return { id, created: true };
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

async function dm(path: string, token: string, body: unknown) {
  const r = await fetch(`${DM}/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const raw = JSON.stringify(j.error ?? j);
    if (/SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(raw)) throw new Error("Google: the sign-in has no upload permission yet. Press Connect Google Ads again on the Connections page.");
    if (/SERVICE_DISABLED|has not been used in project|is disabled/i.test(raw)) throw new Error("Google: the Data Manager API is not switched on in the Google Cloud project yet.");
    throw new Error(`Google Data Manager: ${j.error?.message ?? r.status}`);
  }
  return j as { requestId?: string };
}

export async function googleAudienceChange(c: GCreds, token: string, cid: string, listId: string, hashes: string[], kind: "ingest" | "remove") {
  for (let i = 0; i < hashes.length; i += DM_AUDIENCE_BATCH) await dm(`audienceMembers:${kind}`, token, audienceBody(c, cid, listId, hashes.slice(i, i + DM_AUDIENCE_BATCH), kind));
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

export async function googleSendPurchases(c: GCreds, token: string, cid: string, actionId: string, rows: Purchase[]) {
  for (let i = 0; i < rows.length; i += DM_EVENT_BATCH) await dm("events:ingest", token, purchaseBody(c, cid, actionId, rows.slice(i, i + DM_EVENT_BATCH)));
}
