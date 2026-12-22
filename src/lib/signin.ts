// The two ways to sign in: Google, and a 6-digit code sent by email. Both only work for people on the list.
//
// Google: uses the dashboard's Google Cloud OAuth client (the one Google Ads already uses) unless a separate
// sign-in client is saved in the Connection row "google_signin". Both send people back to the same address that
// is already registered with Google (/api/connect/google/callback), so no Google Cloud change is needed.
// The sign-in app "Syruvia Analytics Sign-in" is External (any Google account: Gmail, other company domains) and asks
// only for name + email, so Google needs no review. Until it is saved, the Ads client's Internal consent screen means
// only syruvia.com Google accounts can use the button.
//
// Email codes are sent through Gmail from a mailbox connected once in Settings > People (Connection row "mailer").
import { createHash, randomInt, randomUUID } from "node:crypto";
import { prisma } from "./db";
import { googleCreds } from "./connect/creds";
import { getConn, saveConn } from "./connect/store";
import { redirectUrl } from "./connect/providers";

export const SIGNIN_STATE_COOKIE = "sa_signin_state";
export const MAILER_STATE_COOKIE = "sa_mailer_state";
const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";

async function signinClient() {
  const own = await getConn("google_signin");
  if (own.secrets.clientId && own.secrets.clientSecret) return { clientId: own.secrets.clientId, clientSecret: own.secrets.clientSecret, own: true };
  const g = await googleCreds();
  return { clientId: g.clientId, clientSecret: g.clientSecret, own: false };
}

export async function googleSigninReady() {
  const c = await signinClient();
  return Boolean(c.clientId && c.clientSecret);
}

/** "any": the sign-in app accepts every Google account. "syruvia": only the Ads app is there (syruvia.com accounts only). */
export async function googleSigninScope(): Promise<"any" | "syruvia" | "none"> {
  const c = await signinClient();
  return !c.clientId || !c.clientSecret ? "none" : c.own ? "any" : "syruvia";
}

export async function googleSigninUrl(origin: string, state: string, hint?: string) {
  const c = await signinClient();
  if (!c.clientId) throw new Error("Google sign-in isn't set up yet. Use the email code for now.");
  return `${GOOGLE_AUTH}?${new URLSearchParams({ client_id: c.clientId, redirect_uri: redirectUrl(origin, "google"), state, response_type: "code",
    scope: "openid email profile", prompt: "select_account", ...(hint ? { login_hint: hint } : {}) })}`;
}

/** Swap Google's code for the person's verified email address. */
export async function googleSigninEmail(origin: string, code: string): Promise<string> {
  const c = await signinClient();
  const r = await fetch(GOOGLE_TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: redirectUrl(origin, "google"), grant_type: "authorization_code" }) });
  const j = await r.json().catch(() => ({}));
  if (!j.id_token) throw new Error(`Google didn't sign you in (${j.error_description || j.error || r.status}). Try again or use the email code.`);
  // The token came straight from Google over HTTPS in exchange for our client secret, so its contents can be trusted as-is.
  const claims = JSON.parse(Buffer.from(String(j.id_token).split(".")[1] ?? "", "base64url").toString("utf8") || "{}");
  if (claims.aud !== c.clientId) throw new Error("Google sign-in answered for another app.");
  if (!claims.email || claims.email_verified === false) throw new Error("Google didn't share a verified email address.");
  return String(claims.email).toLowerCase();
}

// ------------------------------------------------------------- the mailbox that sends codes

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
  if (!m.secrets.refreshToken) throw new Error("Email codes aren't set up yet. Use Continue with Google, or ask whoever runs the dashboard to connect a mailbox in Settings.");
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

async function sendMail(to: string, subject: string, text: string) {
  const { token, from } = await mailToken();
  const raw = [`From: Syruvia Analytics <${from}>`, `To: ${to}`, `Subject: ${subject}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "", text].join("\r\n");
  const r = await gmailSend(token, raw);
  if (!r.ok) throw new Error(`The code email could not be sent (${r.status}). Try Continue with Google.`);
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

// ------------------------------------------------------------- email codes

const CODE_TTL = 10 * 60 * 1000;
const RESEND_AFTER = 45 * 1000;
const MAX_TRIES = 5;
const codeKey = (email: string) => `signin_code:${createHash("sha256").update(email).digest("hex").slice(0, 32)}`;
const codeHash = (email: string, code: string) => createHash("sha256").update(`${email}:${code}:${process.env.CONNECTIONS_SECRET ?? "dev"}`).digest("hex");
type CodeRow = { h: string; exp: number; tries: number; sent: number };

/** Send a code if the email is on the list. Says the same thing either way, so the form can't be used to test who is on the list. */
export async function sendCode(email: string): Promise<void> {
  const person = await prisma.teamMember.findUnique({ where: { email } });
  if (!person) { await new Promise((r) => setTimeout(r, 400)); return; }
  const k = codeKey(email);
  const prev = (await prisma.setting.findUnique({ where: { key: k } }))?.value as CodeRow | undefined;
  if (prev && Date.now() - prev.sent < RESEND_AFTER) return; // just sent one
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const row: CodeRow = { h: codeHash(email, code), exp: Date.now() + CODE_TTL, tries: 0, sent: Date.now() };
  await prisma.setting.upsert({ where: { key: k }, create: { key: k, value: row }, update: { value: row } });
  await sendMail(email, `${code} is your Syruvia Analytics sign-in code`,
    `Hi ${person.name},\r\n\r\nYour sign-in code is ${code}\r\n\r\nIt works for 10 minutes. If you didn't ask for it, you can ignore this email.\r\n\r\nSyruvia Analytics`);
}

/** The person's id if the code is right. Codes work once, for 10 minutes, with 5 tries. */
export async function checkCode(email: string, code: string): Promise<string | null> {
  const k = codeKey(email);
  const row = (await prisma.setting.findUnique({ where: { key: k } }))?.value as CodeRow | undefined;
  if (!row || row.exp < Date.now() || row.tries >= MAX_TRIES) return null;
  if (row.h !== codeHash(email, code.replace(/\D/g, ""))) {
    await prisma.setting.update({ where: { key: k }, data: { value: { ...row, tries: row.tries + 1 } } });
    await new Promise((r) => setTimeout(r, 500));
    return null;
  }
  await prisma.setting.delete({ where: { key: k } }).catch(() => {});
  const person = await prisma.teamMember.findUnique({ where: { email } });
  return person?.id ?? null;
}
