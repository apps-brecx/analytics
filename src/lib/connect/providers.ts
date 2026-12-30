// The platforms on the Connections page: how to sign in (OAuth) or which key to
// paste, and a quick check that the connection works.
import Anthropic from "@anthropic-ai/sdk";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env, getConn, saveConn, type Meta, type Secrets } from "./store";
import { hubCreds, klaviyoAuth, shopifyCreds, googleCreds, metaCreds, tiktokCreds, anthropicKey, veeqoKey, impactCreds } from "./creds";
import { hubGet } from "./hub-sign";
import { GA_SCOPE, GSC_SCOPE } from "../integrations/google-searches";
import { countGoogleOp } from "../integrations/google-quota";
import { GOOGLE_ADS_BASE, googleAccessToken, googleAdsError, googleHeaders } from "../integrations/google";

// Google Ads, plus Google Analytics and Search Console (read only) for what each Google visitor searched.
const GOOGLE_SCOPES = ["https://www.googleapis.com/auth/adwords", "https://www.googleapis.com/auth/datamanager", GA_SCOPE, GSC_SCOPE].join(" ");

export type ProviderId = "shopify" | "meta" | "google" | "tiktok" | "klaviyo" | "veeqo" | "impact" | "anthropic" | "inventory_hub";

export const SHOPIFY_SCOPES = "read_orders,read_all_orders,read_products,read_customers,read_reports,read_analytics,read_shopify_payments_accounts";
const META_V = process.env.META_API_VERSION || "v26.0";
const TT = "https://business-api.tiktok.com/open_api/v1.3";

type Field = { key: string; label: string; secret?: boolean; placeholder?: string; optional?: boolean };
export type Provider = {
  id: ProviderId;
  name: string;
  brings: string;
  oauth: boolean;
  /** One-time app setup fields (OAuth apps) or the key fields (key-only platforms). */
  fields: Field[];
  /** Plain steps for the one-time setup, shown on the card. `{redirect}` is replaced. */
  setup: string[];
  setupLink?: { href: string; label: string };
  /** Secret keys that survive Disconnect (the app setup). */
  keep: string[];
};

export const PROVIDERS: Provider[] = [
  {
    id: "shopify", name: "Shopify", brings: "Orders, products, sales channels, sessions", oauth: true,
    fields: [
      { key: "clientId", label: "Client ID" },
      { key: "clientSecret", label: "Client secret", secret: true },
    ],
    setup: [
      "In the Shopify Dev Dashboard, create an app named Syruvia Analytics.",
      "In its version settings set App URL to {origin}/connections and add the redirect URL {redirect}.",
      `Scopes: ${SHOPIFY_SCOPES}. Release the version.`,
      "Copy the Client ID and secret from Settings into the boxes here, then press Connect.",
    ],
    setupLink: { href: "https://dev.shopify.com/dashboard", label: "Open Shopify Dev Dashboard" },
    keep: ["clientId", "clientSecret", "shop"],
  },
  {
    id: "meta", name: "Meta Ads", brings: "Spend, ads and Meta's own purchase claims", oauth: true,
    fields: [
      { key: "clientId", label: "App ID" },
      { key: "clientSecret", label: "App secret", secret: true },
      { key: "configId", label: "Login configuration ID (Facebook Login for Business)", optional: true },
    ],
    setup: [
      "On developers.facebook.com create an app (type Business) under the Syruvia business.",
      "Add Facebook Login for Business and the Marketing API to it.",
      "Under Facebook Login settings add the redirect URL {redirect}.",
      "Copy the App ID and App secret (App settings, Basic) here, then press Connect.",
    ],
    setupLink: { href: "https://developers.facebook.com/apps/", label: "Open Meta for Developers" },
    keep: ["clientId", "clientSecret", "configId"],
  },
  {
    id: "google", name: "Google Ads", brings: "Spend, conversions, and what each Google visitor searched", oauth: true,
    fields: [
      { key: "clientId", label: "OAuth client ID" },
      { key: "clientSecret", label: "OAuth client secret", secret: true },
      { key: "loginCustomerId", label: "Manager account ID (only if you use one)", optional: true, placeholder: "123-456-7890" },
    ],
    setup: [
      "In Google Cloud (signed in with your syruvia.com Google account) create a project and enable the Google Ads API.",
      "OAuth consent screen: user type Internal. Then Credentials, Create OAuth client ID, type Web application, redirect URL {redirect}.",
      "In Google Cloud open the Google Ads API Overview page for that project and apply for Explorer access (Google retired developer tokens in September 2026).",
      "For Google visitors' searches, also enable the Google Analytics Data API, Google Analytics Admin API and Google Search Console API in that project.",
      "Paste the client ID and secret here, then press Connect.",
    ],
    setupLink: { href: "https://console.cloud.google.com/apis/credentials", label: "Open Google Cloud credentials" },
    keep: ["clientId", "clientSecret", "developerToken", "loginCustomerId"],
  },
  {
    id: "tiktok", name: "TikTok Ads", brings: "Spend and conversions", oauth: true,
    fields: [
      { key: "clientId", label: "App ID" },
      { key: "clientSecret", label: "Secret", secret: true },
    ],
    setup: [
      "On TikTok for Business Developers, register as a developer and create an app.",
      "Set the Advertiser redirect URL to {redirect} and tick the Ad account management and Reporting scopes.",
      "TikTok reviews the app, usually in 1 to 2 days.",
      "Copy the App ID and Secret here, then press Connect.",
    ],
    setupLink: { href: "https://business-api.tiktok.com/portal/apps", label: "Open TikTok developer portal" },
    keep: ["clientId", "clientSecret"],
  },
  {
    id: "klaviyo", name: "Klaviyo", brings: "Email and SMS campaigns and flows", oauth: true,
    fields: [
      { key: "clientId", label: "Client ID" },
      { key: "clientSecret", label: "Client secret", secret: true },
    ],
    setup: ["Klaviyo: Settings, Manage apps, create an OAuth app with redirect URL {redirect}, read scopes for accounts, campaigns, flows, metrics, events and profiles, and events:write."],
    keep: ["clientId", "clientSecret"],
  },
  {
    // Veeqo has no sign-in button for a private connection (its OAuth is only for apps listed
    // on its app store), so this one is a key: made once in Veeqo and pasted here.
    id: "veeqo", name: "Veeqo", brings: "Shipping label cost per order, straight from Veeqo", oauth: false,
    fields: [{ key: "apiKey", label: "Veeqo API key", secret: true, placeholder: "Vqt/..." }],
    setup: [
      "In Veeqo open Settings, then Employees, and press New Employee. Name it Syruvia Analytics (any email of yours).",
      "Open that employee, press Refresh API Key and copy the key. Use a new employee so the key your other tools use keeps working.",
      "Paste the key here and press Connect Veeqo.",
    ],
    setupLink: { href: "https://app.veeqo.com/employees", label: "Open Veeqo employees" },
    keep: [],
  },
  {
    // Impact has no sign-in button for a brand's own reports; its API takes the account's SID and a token, pasted once.
    id: "impact", name: "Impact (affiliates)", brings: "Commission paid to each partner, per order, and partner names", oauth: false,
    fields: [
      { key: "accountSid", label: "Account SID", placeholder: "IR..." },
      { key: "authToken", label: "Auth Token", secret: true },
    ],
    setup: [
      "In Impact open Settings, then API (under Technical).",
      "Copy the Account SID, and the Auth Token (a read-only token if Impact offers one).",
      "Paste both here and press Connect Impact.",
    ],
    setupLink: { href: "https://app.impact.com", label: "Open Impact" },
    keep: [],
  },
  {
    id: "anthropic", name: "AI analyst (Claude)", brings: "Daily digest and questions", oauth: false,
    fields: [{ key: "apiKey", label: "Claude API key", secret: true, placeholder: "sk-ant-..." }],
    setup: ["In the Claude Console: Settings, API keys, Create key. Paste it here."],
    setupLink: { href: "https://console.anthropic.com/settings/keys", label: "Open Claude Console" },
    keep: [],
  },
  {
    id: "inventory_hub", name: "Inventory Hub (COGS)", brings: "Product costs and shipping label costs", oauth: false,
    fields: [
      { key: "url", label: "Inventory Hub address", placeholder: "https://..." },
      { key: "apiKey", label: "Analytics key (not needed: reads are signed)", secret: true, optional: true },
    ],
    setup: ["Paste the hub's address. The dashboard signs its own reads, so there is no key to copy."],
    keep: [],
  },
];

export const provider = (id: string) => PROVIDERS.find((p) => p.id === id);
/** Platforms Meilech connects with a button. The rest are run by us behind the scenes. */
export const USER_FACING: ProviderId[] = ["shopify", "meta", "google", "tiktok", "klaviyo", "veeqo", "impact"];

const APP_ENV: Record<string, [string, string]> = {
  shopify: ["SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET"],
  meta: ["META_APP_ID", "META_APP_SECRET"],
  google: ["GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET"],
  tiktok: ["TIKTOK_APP_ID", "TIKTOK_APP_SECRET"],
  klaviyo: ["KLAVIYO_CLIENT_ID", "KLAVIYO_CLIENT_SECRET"],
};
/** Our registered app on the platform: from Render env (set by us), else saved on the page. */
export async function appCreds(id: string) {
  const c = await getConn(id);
  const [ie, se] = APP_ENV[id] ?? ["", ""];
  return { clientId: (ie && env(ie)) || c.secrets.clientId || "", clientSecret: (se && env(se)) || c.secrets.clientSecret || "", configId: env("META_LOGIN_CONFIG_ID") || c.secrets.configId || "" };
}
// profiles:read + events:write: match pixel visitors to existing Klaviyo profiles and add their site visits (lib/integrations/klaviyo-visits.ts).
export const KLAVIYO_SCOPES = "accounts:read campaigns:read flows:read metrics:read events:read profiles:read events:write";
const b64url = (b: Buffer) => b.toString("base64url");
export function pkcePair() {
  const verifier = b64url(randomBytes(48));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
}
export const redirectUrl = (origin: string, id: string) => `${origin}/api/connect/${id}/callback`;

// ---------- OAuth: where to send the user ----------

export async function authorizeUrl(id: ProviderId, origin: string, state: string, challenge = ""): Promise<string> {
  const a = await appCreds(id);
  const clientId = a.clientId;
  if (!clientId || !a.clientSecret) throw new Error("This connection isn't ready yet. Claude is still registering the app with the platform.");
  const redirect = redirectUrl(origin, id);
  switch (id) {
    case "shopify": {
      const shop = (await shopifyCreds()).shop;
      return `https://${shop}/admin/oauth/authorize?${new URLSearchParams({ client_id: clientId, scope: SHOPIFY_SCOPES, redirect_uri: redirect, state })}`;
    }
    case "meta": {
      // Business-type apps use a Facebook Login for Business configuration (config_id) instead of scope.
      const how: Record<string, string> = a.configId ? { config_id: a.configId } : { scope: "ads_read,ads_management,business_management" };
      return `https://www.facebook.com/${META_V}/dialog/oauth?${new URLSearchParams({ client_id: clientId, redirect_uri: redirect, state, response_type: "code", ...how })}`;
    }
    case "google":
      return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: clientId, redirect_uri: redirect, state, response_type: "code",
        scope: GOOGLE_SCOPES, access_type: "offline", prompt: "consent", include_granted_scopes: "true" })}`;
    case "tiktok":
      return `https://business-api.tiktok.com/portal/auth?${new URLSearchParams({ app_id: clientId, state, redirect_uri: redirect })}`;
    case "klaviyo":
      return `https://www.klaviyo.com/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirect, scope: KLAVIYO_SCOPES, state, code_challenge_method: "S256", code_challenge: challenge })}`;
    default:
      throw new Error("This platform uses a key, not a sign-in.");
  }
}

// ---------- OAuth: the callback ----------

/** Shopify signs the callback query with the app secret (hex HMAC-SHA256 of the sorted params minus hmac). */
export function shopifyHmacOk(params: URLSearchParams, secret: string): boolean {
  const given = params.get("hmac") || "";
  const msg = [...params.entries()].filter(([k]) => k !== "hmac" && k !== "signature").sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const want = createHmac("sha256", secret).update(msg).digest("hex");
  return given.length === want.length && timingSafeEqual(Buffer.from(given), Buffer.from(want));
}

async function json(r: Response) {
  const t = await r.text();
  try { return JSON.parse(t); } catch { throw new Error(`${r.status} ${t.slice(0, 200)}`); }
}

export async function finishOAuth(id: ProviderId, params: URLSearchParams, origin: string, verifier = "") {
  const { clientId, clientSecret } = await appCreds(id);
  const redirect = redirectUrl(origin, id);
  const now = new Date().toISOString();
  const code = params.get("code") || params.get("auth_code") || "";
  if (!code) throw new Error(params.get("error_description") || params.get("error_message") || params.get("error") || "The sign-in was cancelled.");

  if (id === "shopify") {
    const shop = params.get("shop") || "";
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) throw new Error("Unexpected shop.");
    if (!shopifyHmacOk(params, clientSecret)) throw new Error("Shopify's signature did not match. Check the client secret.");
    const j = await json(await fetch(`https://${shop}/admin/oauth/access_token`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }) }));
    if (!j.access_token) throw new Error(`Shopify: ${JSON.stringify(j).slice(0, 200)}`);
    await saveConn(id, { secrets: { shop, accessToken: j.access_token }, meta: { connectedAt: now, who: shop, scopes: j.scope ?? null, expiresAt: j.expires_in ? new Date(Date.now() + j.expires_in * 1000).toISOString() : null } });
    await check(id);
    return;
  }

  if (id === "meta") {
    const G = `https://graph.facebook.com/${META_V}`;
    const short = await json(await fetch(`${G}/oauth/access_token?${new URLSearchParams({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, code })}`));
    if (!short.access_token) throw new Error(`Meta: ${short.error?.message ?? "no token"}`);
    // Swap for a 60-day token.
    const long = await json(await fetch(`${G}/oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: clientId, client_secret: clientSecret, fb_exchange_token: short.access_token })}`));
    const tokenV = long.access_token || short.access_token;
    const exp = long.expires_in ?? short.expires_in;
    await saveConn(id, { secrets: { accessToken: tokenV }, meta: { connectedAt: now, expiresAt: exp ? new Date(Date.now() + exp * 1000).toISOString() : null } });
    await refreshAccounts(id);
    return;
  }

  if (id === "google") {
    const j = await json(await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, grant_type: "authorization_code" }) }));
    if (!j.refresh_token) throw new Error(`Google: ${j.error_description || j.error || "no refresh token came back; press Connect again"}`);
    await saveConn(id, { secrets: { refreshToken: j.refresh_token }, meta: { connectedAt: now, expiresAt: null, scope: typeof j.scope === "string" ? j.scope : null } });
    await refreshAccounts(id);
    return;
  }

  if (id === "tiktok") {
    const j = await json(await fetch(`${TT}/oauth2/access_token/`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ app_id: clientId, secret: clientSecret, auth_code: code }) }));
    if (j.code !== 0 || !j.data?.access_token) throw new Error(`TikTok: ${j.message ?? "no token"}`);
    await saveConn(id, { secrets: { accessToken: j.data.access_token }, meta: { connectedAt: now, expiresAt: null } });
    await refreshAccounts(id);
    return;
  }
  if (id === "klaviyo") {
    const j = await json(await fetch("https://a.klaviyo.com/oauth/token", { method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}` },
      body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect }) }));
    if (!j.refresh_token) throw new Error(`Klaviyo: ${j.error_description || j.error || "no token"}`);
    await saveConn(id, { secrets: { refreshToken: j.refresh_token, accessToken: j.access_token, accessExpires: String(Date.now() + (j.expires_in ?? 3600) * 1000) }, meta: { connectedAt: now, expiresAt: null, scope: typeof j.scope === "string" ? j.scope : KLAVIYO_SCOPES } });
    await check(id);
    return;
  }
  throw new Error("Unknown platform");
}

// ---------- Ad accounts the sign-in can see ----------

export async function refreshAccounts(id: ProviderId): Promise<void> {
  const cur = await getConn(id);
  let accounts: { id: string; name: string }[] = [];
  let who: string | null = cur.meta.who ?? null;
  const extra: Partial<Meta> = {};
  let secrets: Secrets | undefined;

  try {
    if (id === "meta") {
      const { token } = await metaCreds();
      const G = `https://graph.facebook.com/${META_V}`;
      const me = await json(await fetch(`${G}/me?${new URLSearchParams({ fields: "name", access_token: token })}`));
      who = me.name ?? who;
      const a = await json(await fetch(`${G}/me/adaccounts?${new URLSearchParams({ fields: "account_id,name,account_status", limit: "200", access_token: token })}`));
      if (a.error) throw new Error(a.error.message);
      accounts = (a.data ?? []).map((x: { account_id: string; name: string }) => ({ id: x.account_id, name: x.name }));
    } else if (id === "google") {
      const g = await googleCreds();
      const t = await googleAccessToken(g);
      const base = { ...g, loginCustomerId: "" };
      await countGoogleOp("FROM accessible_customers");
      const r = await json(await fetch(`${GOOGLE_ADS_BASE}/customers:listAccessibleCustomers`, { headers: googleHeaders(base, t) }));
      if (r.error) throw new Error(googleAdsError(r.error));
      const ids: string[] = (r.resourceNames ?? []).map((n: string) => n.split("/")[1]);
      for (const cid of ids) {
        await countGoogleOp("FROM customer_client");
        const q = await json(await fetch(`${GOOGLE_ADS_BASE}/customers/${cid}/googleAds:search`, { method: "POST", headers: googleHeaders(base, t),
          body: JSON.stringify({ query: "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.level FROM customer_client WHERE customer_client.level <= 1" }) })).catch(() => null);
        // A project Google has not approved yet can list the logins but not read them: say so instead of listing nameless accounts.
        if (q?.error && /not yet approved/.test(googleAdsError(q.error))) throw new Error(googleAdsError(q.error));
        const rows: { customerClient: { id: string; descriptiveName?: string; manager?: boolean; level?: string } }[] = q?.results ?? [];
        const self = rows.find((x) => String(x.customerClient.level ?? "0") === "0");
        if (self?.customerClient.manager) {
          // A manager account: list its client accounts and sign in through it.
          const clients = rows.filter((x) => !x.customerClient.manager);
          for (const x of clients) accounts.push({ id: String(x.customerClient.id), name: x.customerClient.descriptiveName || String(x.customerClient.id) });
          // Go through the manager only for accounts this login cannot open directly.
          if (!g.loginCustomerId && clients.some((x) => !ids.includes(String(x.customerClient.id)))) secrets = { loginCustomerId: cid };
        } else {
          accounts.push({ id: cid, name: self?.customerClient.descriptiveName || cid });
        }
      }
      accounts = [...new Map(accounts.map((a) => [a.id, a])).values()];
    } else if (id === "tiktok") {
      const { token, appId, secret } = await tiktokCreds();
      const j = await json(await fetch(`${TT}/oauth2/advertiser/get/?${new URLSearchParams({ app_id: appId, secret })}`, { headers: { "Access-Token": token } }));
      if (j.code !== 0) throw new Error(`TikTok: ${j.message}`);
      accounts = (j.data?.list ?? []).map((x: { advertiser_id: string; advertiser_name: string }) => ({ id: String(x.advertiser_id), name: x.advertiser_name }));
    } else {
      return check(id);
    }
  } catch (e) {
    await saveConn(id, { meta: { check: { ok: false, at: new Date().toISOString(), message: (e as Error).message } } });
    return;
  }

  // Keep earlier choices; on first connect pick every account (Meta: the ones already in use if known).
  const known = new Set(accounts.map((a) => a.id));
  let selected = (cur.meta.selected ?? []).filter((s) => known.has(s));
  if (!selected.length) {
    const preset = id === "meta" ? (process.env.META_AD_ACCOUNTS || "").split(",").map((s) => s.trim()).filter((s) => known.has(s)) : [];
    selected = preset.length ? preset : accounts.map((a) => a.id);
  }
  await saveConn(id, { secrets, meta: { accounts, selected, who, ...extra,
    check: { ok: accounts.length > 0, at: new Date().toISOString(), message: accounts.length ? `${accounts.length} ad account${accounts.length === 1 ? "" : "s"} found` : "Signed in, but no ad accounts are visible to this login" } } });
}

// ---------- Quick check ----------

export async function check(id: ProviderId): Promise<void> {
  let ok = true, message = "Working";
  let who: string | undefined;
  try {
    if (id === "shopify") {
      const c = await shopifyCreds();
      const { shopifyGql } = await import("../integrations/shopify");
      const d = await shopifyGql<{ shop: { name: string } }>("{ shop { name } }");
      who = `${d.shop.name} (${c.shop})`;
    } else if (id === "klaviyo") {
      const r = await fetch("https://a.klaviyo.com/api/accounts/", { headers: { Authorization: await klaviyoAuth(), revision: "2025-10-15", accept: "application/vnd.api+json" } });
      if (!r.ok) throw new Error(`Klaviyo said ${r.status}. Check the key.`);
      const j = await r.json();
      who = j.data?.[0]?.attributes?.contact_information?.organization_name;
    } else if (id === "anthropic") {
      const key = await anthropicKey();
      await new Anthropic({ apiKey: key }).models.list({ limit: 1 });
    } else if (id === "veeqo") {
      const key = await veeqoKey();
      if (!key) throw new Error("Paste the Veeqo API key");
      const { veeqoCheck } = await import("../integrations/veeqo");
      who = (await veeqoCheck(key)).who ?? undefined;
    } else if (id === "impact") {
      const c = await impactCreds();
      if (!c.sid || !c.token) throw new Error("Paste the Account SID and Auth Token");
      const { impactCheck } = await import("../integrations/impact");
      who = (await impactCheck(c)).who ?? undefined;
    } else if (id === "inventory_hub") {
      const hub = await hubCreds();
      if (!/^https?:\/\//.test(hub.url)) throw new Error("The address should start with https://");
      const r = await hubGet(hub, `/api/ppc/product-cogs?asOf=${new Date().toISOString().slice(0, 10)}`);
      if (!r.ok) throw new Error(`Inventory Hub said ${r.status}${r.status === 401 ? ": it does not recognise this dashboard" : ""}`);
    } else {
      return refreshAccounts(id);
    }
  } catch (e) {
    ok = false; message = (e as Error).message.slice(0, 300);
  }
  await saveConn(id, { meta: { check: { ok, at: new Date().toISOString(), message }, ...(who ? { who } : {}) } });
}
