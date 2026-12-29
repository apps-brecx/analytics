// What each sync needs, from the Connections page first and env vars second.
import { env, getConn, list, saveConn } from "./store";

const pick = (a?: string, b?: string) => a || b || "";

export async function shopifyCreds() {
  const c = await getConn("shopify");
  return {
    shop: pick(c.secrets.shop, env("SHOPIFY_STORE_DOMAIN")) || "1afd15-57.myshopify.com",
    accessToken: pick(c.secrets.accessToken, env("SHOPIFY_ADMIN_TOKEN")),
    clientId: pick(c.secrets.clientId, env("SHOPIFY_CLIENT_ID")),
    clientSecret: pick(c.secrets.clientSecret, env("SHOPIFY_CLIENT_SECRET")),
  };
}

export async function metaCreds() {
  const c = await getConn("meta");
  const token = pick(c.secrets.accessToken, env("META_ACCESS_TOKEN"));
  const accounts = c.meta.selected?.length ? c.meta.selected : list(env("META_AD_ACCOUNTS"));
  return { token, accounts: accounts.map((a) => a.replace(/^act_/, "")), appId: pick(c.secrets.clientId, env("META_APP_ID")), appSecret: pick(c.secrets.clientSecret, env("META_APP_SECRET")) };
}

export async function googleCreds() {
  const c = await getConn("google");
  return {
    clientId: pick(c.secrets.clientId, env("GOOGLE_ADS_CLIENT_ID")),
    clientSecret: pick(c.secrets.clientSecret, env("GOOGLE_ADS_CLIENT_SECRET")),
    refreshToken: pick(c.secrets.refreshToken, env("GOOGLE_ADS_REFRESH_TOKEN")),
    developerToken: pick(c.secrets.developerToken, env("GOOGLE_ADS_DEVELOPER_TOKEN")),
    customerIds: (c.meta.selected?.length ? c.meta.selected : list(env("GOOGLE_ADS_CUSTOMER_IDS"))).map((s) => s.replace(/-/g, "")),
    loginCustomerId: pick(c.secrets.loginCustomerId, env("GOOGLE_ADS_LOGIN_CUSTOMER_ID")).replace(/-/g, ""),
  };
}

export async function tiktokCreds() {
  const c = await getConn("tiktok");
  return {
    token: pick(c.secrets.accessToken, env("TIKTOK_ACCESS_TOKEN")),
    advertiserIds: c.meta.selected?.length ? c.meta.selected : list(env("TIKTOK_ADVERTISER_IDS")),
    appId: pick(c.secrets.clientId, env("TIKTOK_APP_ID")),
    secret: pick(c.secrets.clientSecret, env("TIKTOK_APP_SECRET")),
  };
}

export async function klaviyoKey() {
  return pick((await getConn("klaviyo")).secrets.apiKey, env("KLAVIYO_API_KEY"));
}

/** Authorization header for Klaviyo: the Connect sign-in (OAuth, refreshed hourly) or a private key. */
export async function klaviyoAuth(): Promise<string> {
  const c = await getConn("klaviyo");
  if (c.secrets.refreshToken) {
    if (c.secrets.accessToken && Number(c.secrets.accessExpires || 0) > Date.now() + 120_000) return `Bearer ${c.secrets.accessToken}`;
    const id = env("KLAVIYO_CLIENT_ID") || c.secrets.clientId, secret = env("KLAVIYO_CLIENT_SECRET") || c.secrets.clientSecret;
    const r = await fetch("https://a.klaviyo.com/oauth/token", { method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: c.secrets.refreshToken }) });
    const j = await r.json().catch(() => ({}));
    if (!j.access_token) throw new Error(j.error === "invalid_grant" ? "Klaviyo sign-in ended: press Reconnect on the Connections page" : `Klaviyo token: ${j.error ?? r.status}`);
    await saveConn("klaviyo", { secrets: { accessToken: j.access_token, accessExpires: String(Date.now() + (j.expires_in ?? 3600) * 1000), ...(j.refresh_token ? { refreshToken: j.refresh_token } : {}) } });
    return `Bearer ${j.access_token}`;
  }
  const key = await klaviyoKey();
  if (!key) throw new Error("Klaviyo is not connected: press Connect Klaviyo on the Connections page");
  return `Klaviyo-API-Key ${key}`;
}

/** Where Inventory Hub lives, wherever it is hosted. */
export const HUB_HOME = "https://inventory.brecx.com";
/**
 * The hub's own domain follows it when it changes host; a host's address does not. When the hub moved on 2026-12-23
 * its old onrender.com copy kept answering from a database nothing updates any more, so label costs stopped without an
 * error. An old host address is always read as the hub's domain.
 */
export function hubUrl(saved: string): string {
  const url = saved.trim().replace(/\/+$/, "");
  return /^https?:\/\/inventory-hub[a-z0-9-]*\.onrender\.com$/i.test(url) ? HUB_HOME : url;
}

export async function hubCreds() {
  const c = await getConn("inventory_hub");
  return { url: hubUrl(pick(c.secrets.url, env("INVENTORY_HUB_URL"))), apiKey: pick(c.secrets.apiKey, env("INVENTORY_HUB_API_KEY")) };
}

export async function veeqoKey() {
  return pick((await getConn("veeqo")).secrets.apiKey, env("VEEQO_API_KEY"));
}

export async function impactCreds() {
  const s = (await getConn("impact")).secrets;
  return { sid: pick(s.accountSid, env("IMPACT_ACCOUNT_SID")), token: pick(s.authToken, env("IMPACT_AUTH_TOKEN")) };
}

export async function anthropicKey() {
  return pick((await getConn("anthropic")).secrets.apiKey, env("ANTHROPIC_API_KEY"));
}
