// One status line per platform for the Connections page and Settings.
import { getConn, env, type Conn } from "./store";
import { anthropicKey, googleCreds, hubCreds, impactCreds, klaviyoKey, metaCreds, shopifyCreds, tiktokCreds, veeqoKey } from "./creds";
import { appCreds, type ProviderId } from "./providers";

export type Status = { state: "connected" | "ready" | "setup" | "problem"; label: string; fromEnv?: boolean; conn: Conn };

export async function status(id: ProviderId): Promise<Status> {
  const conn = await getConn(id);
  const s = conn.secrets;
  const problem = conn.meta.check && !conn.meta.check.ok ? conn.meta.check.message : null;
  const app = await appCreds(id);
  const appReady = Boolean(app.clientId && app.clientSecret);
  const notReady = "Claude is setting this up";
  const out = (state: Status["state"], label: string, fromEnv = false): Status => ({ state, label, fromEnv, conn });

  switch (id) {
    case "shopify": {
      const c = await shopifyCreds();
      const signedIn = Boolean(s.accessToken) || (appReady && conn.meta.check?.ok);
      if (problem && (s.accessToken || appReady)) return out("problem", problem);
      if (signedIn || c.accessToken) return out("connected", "Connected");
      return out(appReady ? "ready" : "setup", appReady ? "Ready: press Connect" : notReady);
    }
    case "meta": {
      const c = await metaCreds();
      if (problem && s.accessToken) return out("problem", problem);
      if (s.accessToken) {
        const exp = conn.meta.expiresAt ? Math.round((Date.parse(conn.meta.expiresAt) - Date.now()) / 864e5) : null;
        if (exp !== null && exp <= 0) return out("problem", "The sign-in ended. Press Reconnect.");
        if (!c.accounts.length) return out("problem", "No ad account ticked");
        return out("connected", exp !== null && exp <= 10 ? `Connected; press Reconnect within ${exp} day${exp === 1 ? "" : "s"}` : "Connected");
      }
      if (env("META_ACCESS_TOKEN") && c.accounts.length) return out("connected", "Connected (set in Render)", true);
      return out(appReady ? "ready" : "setup", appReady ? "Ready: press Connect" : notReady);
    }
    case "google": {
      const c = await googleCreds();
      if (problem && s.refreshToken) return out("problem", problem);
      if (s.refreshToken) {
        if (!c.customerIds.length) return out("problem", "No ad account ticked");
        return out("connected", "Connected");
      }
      if (env("GOOGLE_ADS_REFRESH_TOKEN") && c.customerIds.length) return out("connected", "Connected (set in Render)", true);
      return out(appReady ? "ready" : "setup", appReady ? "Ready: press Connect" : notReady);
    }
    case "tiktok": {
      const c = await tiktokCreds();
      if (problem && s.accessToken) return out("problem", problem);
      if (s.accessToken) return c.advertiserIds.length ? out("connected", "Connected") : out("problem", "No ad account ticked");
      if (env("TIKTOK_ACCESS_TOKEN") && c.advertiserIds.length) return out("connected", "Connected (set in Render)", true);
      return out(appReady ? "ready" : "setup", appReady ? "Ready: press Connect" : notReady);
    }
    case "klaviyo": {
      if (problem && (s.refreshToken || s.apiKey)) return out("problem", problem);
      if (s.refreshToken || (await klaviyoKey())) return out("connected", "Connected");
      return out(appReady ? "ready" : "setup", appReady ? "Ready: press Connect" : notReady);
    }
    case "veeqo": {
      const saved = Boolean(s.apiKey);
      if (problem && saved) return out("problem", problem);
      if (await veeqoKey()) return out("connected", saved ? "Connected" : "Connected (set in Render)", !saved);
      return out("ready", "Ready: paste the key");
    }
    case "impact": {
      const saved = Boolean(s.accountSid && s.authToken);
      if (problem && saved) return out("problem", problem);
      const c = await impactCreds();
      if (c.sid && c.token) return out("connected", saved ? "Connected" : "Connected (set in Render)", !saved);
      return out("ready", "Ready: paste the SID and token");
    }
    case "anthropic":
    case "inventory_hub": {
      const has = id === "anthropic" ? Boolean(await anthropicKey()) : Boolean((await hubCreds()).url && (await hubCreds()).apiKey);
      const saved = id === "inventory_hub" ? Boolean(s.url && s.apiKey) : Boolean(s.apiKey);
      if (problem && saved) return out("problem", problem);
      if (has) return out("connected", saved ? "Connected" : "Connected (set in Render)", !saved);
      return out("setup", "Paste the key");
    }
  }
}
