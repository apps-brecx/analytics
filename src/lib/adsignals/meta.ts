// Meta custom audiences (customer lists) through the Marketing API.
// Needs the ads_management permission on the Meta sign-in and the Custom Audience terms
// accepted once per ad account. Members are sent as EMAIL_SHA256, only the changes each run.
import { metaCreds } from "../connect/creds";
import { AUDIENCE_NOTE, AUDIENCE_PREFIX } from "./config";

const V = process.env.META_API_VERSION || "v26.0";
const G = `https://graph.facebook.com/${V}`;
export const META_BATCH = 10_000;

type MetaErr = { error?: { message?: string; code?: number; error_subcode?: number } };
async function call<T>(method: "GET" | "POST" | "DELETE", path: string, token: string, params: Record<string, string> = {}): Promise<T> {
  const body = new URLSearchParams({ ...params, access_token: token });
  const url = method === "GET" ? `${G}/${path}?${body}` : `${G}/${path}`;
  for (let a = 0; a < 4; a++) {
    const r = await fetch(url, method === "GET" ? {} : { method, body, headers: { "content-type": "application/x-www-form-urlencoded" } });
    const j = (await r.json().catch(() => ({}))) as T & MetaErr;
    if (j.error) {
      if ([4, 17, 32, 613, 80003].includes(j.error.code ?? 0) && a < 3) { await new Promise((s) => setTimeout(s, 30_000 * (a + 1))); continue; }
      const e = new Error(`Meta: ${j.error.message ?? "error"}`) as Error & { code?: number };
      e.code = j.error.code;
      throw e;
    }
    return j;
  }
  throw new Error("Meta: rate limited");
}

/** The upload body Meta wants: one column of hashed emails. */
export const metaPayload = (hashes: string[]) => JSON.stringify({ schema: "EMAIL_SHA256", data: hashes.map((h) => [h]) });

export async function metaPermissions(token: string) {
  const j = await call<{ data: { permission: string; status: string }[] }>("GET", "me/permissions", token);
  return j.data.filter((p) => p.status === "granted").map((p) => p.permission);
}

/** Whether the Custom Audience terms were accepted on the ad account (Meta refuses customer lists until they are). */
export async function metaTerms(token: string, account: string) {
  const j = await call<{ name?: string; tos_accepted?: Record<string, number> }>("GET", `act_${account}`, token, { fields: "name,tos_accepted" });
  return { name: j.name ?? account, accepted: Boolean(j.tos_accepted?.custom_audience_tos) };
}

export async function metaToken() {
  const c = await metaCreds();
  if (!c.token) throw new Error("Meta is not connected");
  return c;
}

/** The audience's id, creating it if it does not exist (or was deleted in Ads Manager). */
export async function ensureMetaAudience(token: string, account: string, name: string, existing?: string | null) {
  if (existing) {
    try { await call("GET", existing, token, { fields: "id" }); return { id: existing, created: false }; }
    catch (e) { if ((e as { code?: number }).code !== 100) throw e; }
  }
  const j = await call<{ id: string }>("POST", `act_${account}/customaudiences`, token, {
    name: AUDIENCE_PREFIX + name, subtype: "CUSTOM", customer_file_source: "USER_PROVIDED_ONLY", description: AUDIENCE_NOTE,
  });
  return { id: j.id, created: true };
}

export async function metaAdd(token: string, audienceId: string, hashes: string[]) {
  for (let i = 0; i < hashes.length; i += META_BATCH) await call("POST", `${audienceId}/users`, token, { payload: metaPayload(hashes.slice(i, i + META_BATCH)) });
}
export async function metaRemove(token: string, audienceId: string, hashes: string[]) {
  for (let i = 0; i < hashes.length; i += META_BATCH) await call("DELETE", `${audienceId}/users`, token, { payload: metaPayload(hashes.slice(i, i + META_BATCH)) });
}

// ---------- Purchases through the Conversions API, from our own server ----------

export type MetaPurchase = { orderId: string; at: Date; value: number; emailHash: string | null; visitorHash: string | null; fbc: string | null; ua: string; ip: string | null; url: string };
export const META_EVENT_BATCH = 500;

/** One Purchase event. event_id "sa_order_<id>" stays the same if an order is ever re-sent, so Meta drops the repeat. */
export function metaPurchaseEvent(p: MetaPurchase) {
  return {
    event_name: "Purchase",
    event_time: Math.floor(p.at.getTime() / 1000),
    event_id: `sa_order_${p.orderId}`,
    action_source: "website",
    event_source_url: p.url,
    user_data: {
      ...(p.emailHash ? { em: [p.emailHash] } : {}),
      ...(p.visitorHash ? { external_id: [p.visitorHash] } : {}),
      ...(p.fbc ? { fbc: p.fbc } : {}),
      client_user_agent: p.ua,
      ...(p.ip ? { client_ip_address: p.ip } : {}),
      country: ["79adb2a2fce5c6ba215fe5f27f532d4e7edbac4b6a5e09e1ef3a08084a904621"], // sha256("us")
    },
    custom_data: { currency: "USD", value: Math.round(p.value * 100) / 100, order_id: p.orderId },
  };
}

export async function metaSendPurchases(token: string, dataset: string, rows: MetaPurchase[]) {
  let received = 0;
  for (let i = 0; i < rows.length; i += META_EVENT_BATCH) {
    const j = await call<{ events_received?: number }>("POST", `${dataset}/events`, token, { data: JSON.stringify(rows.slice(i, i + META_EVENT_BATCH).map(metaPurchaseEvent)) });
    received += j.events_received ?? 0;
  }
  return received;
}
