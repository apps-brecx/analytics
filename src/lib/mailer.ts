// Email from the dashboard (scheduled reports and alerts), sent through Gmail from a mailbox connected once in
// Settings > People (Connection row "mailer"), with the dashboard's own Google Cloud client.
import { randomUUID } from "node:crypto";
import { googleCreds } from "./connect/creds";
import { getConn, saveConn } from "./connect/store";
import { redirectUrl } from "./connect/providers";

export const MAILER_STATE_COOKIE = "sa_mailer_state";
const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";

export async function mailerUrl(origin: string, state: string) {
  const g = await googleCreds();
  if (!g.clientId) throw new Error("Connect Google Ads first; the email sender uses the same Google app.");
  return `${GOOGLE_AUTH}?${new URLSearchParams({ client_id: g.clientId, redirect_uri: redirectUrl(origin, "google"), state, response_type: "code",
    scope: "openid email https://www.googleapis.com/auth/gmail.send", access_type: "offline", prompt: "consent" })}`;
}

export async function finishMailer(origin: string, code: string) {
  const g = await googleCreds();
  const r = await fetch(GOOGLE_TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: g.clientId, client_secret: g.clientSecret, redirect_uri: redirectUrl(origin, "google"), grant_type: "authorization_code" }) });
  const j = await r.json().catch(() => ({}));
  if (!j.refresh_token) throw new Error(`Google: ${j.error_description || j.error || "no refresh token came back; press Connect again"}`);
  const claims = j.id_token ? JSON.parse(Buffer.from(String(j.id_token).split(".")[1] ?? "", "base64url").toString("utf8") || "{}") : {};
  await saveConn("mailer", { secrets: { refreshToken: j.refresh_token }, meta: { connectedAt: new Date().toISOString(), who: claims.email ?? null } });
}

export async function mailerState(): Promise<{ ready: boolean; from: string | null }> {
  const m = await getConn("mailer");
  return { ready: Boolean(m.secrets.refreshToken), from: (m.meta.who as string | null) ?? null };
}

async function mailToken() {
  const m = await getConn("mailer");
  const g = await googleCreds();
  if (!m.secrets.refreshToken) throw new Error("No mailbox is connected yet: connect one in Settings > People.");
  const t = await (await fetch(GOOGLE_TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: g.clientId, client_secret: g.clientSecret, refresh_token: m.secrets.refreshToken, grant_type: "refresh_token" }) })).json().catch(() => ({}));
  if (!t.access_token) throw new Error("The email sender needs to be connected again (Settings > People).");
  return { token: t.access_token as string, from: (m.meta.who as string | null) ?? "me" };
}

async function gmailSend(token: string, raw: string) {
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(raw, "utf8").toString("base64url") }) });
  return r;
}

const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");

/** Send an email with a plain and an HTML part, and optional text attachments (reports' scheduled emails and alerts). */
export async function sendMailMessage(m: { to: string[]; subject: string; text: string; html?: string; attachments?: { name: string; type: string; content: string }[] }) {
  const { token, from } = await mailToken();
  const mixed = `m_${randomUUID()}`, alt = `a_${randomUUID()}`;
  const lines = [`From: Syruvia Analytics <${from}>`, `To: ${m.to.join(", ")}`, `Subject: ${header(m.subject)}`, "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${mixed}"`, "",
    `--${mixed}`, `Content-Type: multipart/alternative; boundary="${alt}"`, "",
    `--${alt}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(m.text),
    ...(m.html ? [`--${alt}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(m.html)] : []),
    `--${alt}--`,
    ...(m.attachments ?? []).flatMap((a) => [`--${mixed}`, `Content-Type: ${a.type}; name="${a.name.replace(/"/g, "")}"`, `Content-Disposition: attachment; filename="${a.name.replace(/"/g, "")}"`, "Content-Transfer-Encoding: base64", "", b64(a.content)]),
    `--${mixed}--`, ""];
  const r = await gmailSend(token, lines.join("\r\n"));
  if (!r.ok) throw new Error(`The email could not be sent (${r.status}).`);
}
