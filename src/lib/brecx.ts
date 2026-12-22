// Sign-in with the Brecx account (auth.brecx.com): one login for every company app, given and taken away on
// the Brecx Team page. Off until its two settings are on the web service; until then nothing here runs and
// the dashboard's own sign-in works as before.
//
//   BRECX_AUTH_URL       https://auth.brecx.com
//   BRECX_CLIENT_ID      analytics
//   BRECX_CLIENT_SECRET  only if the app was given one there. Without it the sign-in rests on PKCE, the one-time
//                        code and the exact return address, so there is no shared secret to keep.
//
// It is OpenID Connect's code flow with PKCE. After signing in, the dashboard keeps its own cookie and asks
// Brecx about once a minute whether the person may still use it, so taking access away, removing someone or
// signing out of Brecx closes the dashboard too. If Brecx can't be reached, the last answer stands for 12 hours.
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";

export const BRECX_STATE_COOKIE = "sa_brecx_state";
export type BrecxRole = "viewer" | "editor";
export type BrecxPerson = { sub: string; sid: string; email: string; name: string; role: BrecxRole };

function config() {
  const url = (process.env.BRECX_AUTH_URL ?? "").trim().replace(/\/+$/, "");
  const id = (process.env.BRECX_CLIENT_ID ?? "").trim();
  const secret = (process.env.BRECX_CLIENT_SECRET ?? "").trim();
  return url && id ? { url, id, secret } : null;
}
const secretOf = (c: { secret: string }): Record<string, string> => (c.secret ? { client_secret: c.secret } : {});
export const brecxEnabled = () => config() !== null;

/** Anything but "editor" can only look: a level this app doesn't know must never open more than that. */
export const brecxRole = (v: unknown): BrecxRole => (v === "editor" ? "editor" : "viewer");

const redirectUri = (origin: string) => `${origin}/api/auth/brecx/callback`;
const random = () => randomBytes(32).toString("base64url");

/** Where to send the browser, and what to keep in its cookie until it comes back. `google`: straight to Google, still as the Brecx account. */
export function brecxStart(origin: string, next: string, choose = false, google = false) {
  const c = config();
  if (!c) throw new Error("Brecx sign-in isn't set up yet.");
  const kept = { state: random(), nonce: random(), verifier: random(), next };
  const url = `${c.url}/oauth/authorize?${new URLSearchParams({
    client_id: c.id, redirect_uri: redirectUri(origin), response_type: "code", scope: "openid email profile", state: kept.state, nonce: kept.nonce,
    code_challenge: createHash("sha256").update(kept.verifier).digest("base64url"), code_challenge_method: "S256", ...(choose ? { prompt: "select_account" } : {}), ...(google ? { idp: "google" } : {}),
  })}`;
  return { url, cookie: Buffer.from(JSON.stringify(kept)).toString("base64url") };
}

export function readKept(cookie: string | undefined): { state: string; nonce: string; verifier: string; next: string } | null {
  try {
    const k = JSON.parse(Buffer.from(cookie ?? "", "base64url").toString("utf8"));
    return [k.state, k.nonce, k.verifier, k.next].every((v) => typeof v === "string" && v) ? k : null;
  } catch { return null; }
}

const post = (url: string, body: Record<string, string>, ms: number) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), cache: "no-store", signal: AbortSignal.timeout(ms) });

/** Swap the one-time code for who signed in. */
export async function brecxFinish(origin: string, code: string, kept: { nonce: string; verifier: string }): Promise<BrecxPerson> {
  const c = config();
  if (!c) throw new Error("Brecx sign-in isn't set up yet.");
  const r = await post(`${c.url}/oauth/token`, { grant_type: "authorization_code", code, redirect_uri: redirectUri(origin), code_verifier: kept.verifier, client_id: c.id, ...secretOf(c) }, 10_000);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || typeof j.id_token !== "string") throw new Error("Brecx didn't sign you in. Try again.");
  const t = await verifyIdToken(j.id_token, c);
  if (t.nonce !== kept.nonce || !t.sub || !t.sid || !t.email) throw new Error("Brecx's answer didn't match this sign-in. Try again.");
  return { sub: String(t.sub), sid: String(t.sid), email: String(t.email).toLowerCase(), name: String(t.name || String(t.email).split("@")[0]), role: brecxRole(t.role) };
}

async function verifyIdToken(token: string, c: { url: string; id: string }): Promise<Record<string, unknown>> {
  const bad = new Error("Brecx's answer could not be checked. Try again.");
  const [head, body, sig] = token.split(".");
  if (!head || !body || !sig) throw bad;
  const read = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
  const { alg, kid } = read(head);
  if (alg !== "EdDSA") throw bad;
  const jwks = await (await fetch(`${c.url}/.well-known/jwks.json`, { cache: "no-store", signal: AbortSignal.timeout(10_000) })).json();
  const jwk = jwks?.keys?.find((k: { kid?: string }) => k.kid === kid);
  if (!jwk || !verify(null, Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(sig, "base64url"))) throw bad;
  const t = read(body);
  if (t.iss !== c.url || t.aud !== c.id || !(Number(t.exp) * 1000 > Date.now())) throw bad;
  return t;
}

// ------------------------------------------------------------- still allowed?

const CHECK_EVERY = 60_000;
export const GRACE = 12 * 60 * 60 * 1000;
type Known = { role: BrecxRole | null; at: number }; // role null: no access
const known = new Map<string, Known>();
const asking = new Map<string, Promise<Known | null>>();

/** Brecx's answer about one sign-in, or null when it gave none. */
async function ask(sub: string, sid: string): Promise<Known | null> {
  const c = config();
  if (!c) return null;
  try {
    const r = await post(`${c.url}/oauth/session`, { client_id: c.id, ...secretOf(c), sub, sid }, 4000);
    if (!r.ok) throw new Error(`Brecx answered ${r.status}`);
    const j = await r.json();
    if (typeof j.active !== "boolean") throw new Error("Brecx's answer made no sense");
    return { role: j.active ? brecxRole(j.role) : null, at: Date.now() };
  } catch (e) {
    console.error("[brecx] check", (e as Error).message);
    return null;
  }
}

/**
 * The person's level now, or null for no access. Asked at most once a minute per sign-in. `last` is the answer saved
 * with the person, for when this server just started and Brecx can't be reached.
 */
export async function brecxLevel(sub: string, sid: string, last: { role: string | null; at: Date | null }): Promise<{ role: BrecxRole | null; fresh: boolean }> {
  const k = `${sub}.${sid}`;
  const have = known.get(k);
  if (have && Date.now() - have.at < CHECK_EVERY) return { role: have.role, fresh: false };
  let p = asking.get(k);
  if (!p) { p = ask(sub, sid).finally(() => asking.delete(k)); asking.set(k, p); }
  const now = await p;
  if (now) {
    if (known.size > 5000) known.clear();
    known.set(k, now);
    return { role: now.role, fresh: true };
  }
  if (have) return { role: Date.now() - have.at < GRACE ? have.role : null, fresh: false };
  return { role: last.role && last.at && Date.now() - last.at.getTime() < GRACE ? brecxRole(last.role) : null, fresh: false };
}

/** For tests. */
export const forgetBrecxAnswers = () => known.clear();
