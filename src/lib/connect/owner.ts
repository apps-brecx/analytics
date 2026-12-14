// Who may change settings and see single-shopper records.
//
// There used to be an "owner browser" lock here: the first browser to save a
// connection became the only one allowed to make changes, and clearing cookies
// lost that for good. That is gone. Now:
// - If DASHBOARD_PASSWORD is set on the server, any browser or phone signs in
//   once with that password (/signin) and stays signed in for 400 days.
//   Clearing cookies only means typing the password again. Changing the
//   password signs every browser out.
// - If DASHBOARD_PASSWORD is not set, there is no lock at all.
//
// The exported names (ownerState, requireOwner) are kept so callers need no change.
import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { sha256 } from "./crypto";

const COOKIE = "sa_auth";
const MAX_AGE = 60 * 60 * 24 * 400; // the longest browsers allow

function password(): string {
  return (process.env.DASHBOARD_PASSWORD ?? "").trim();
}

/** True when a password is set on the server, i.e. browsers need to sign in. */
export function passwordRequired() {
  return password().length > 0;
}

// The cookie holds a value derived from the password, never the password itself.
function ticket(pw: string) {
  return createHmac("sha256", sha256(pw)).update("syruvia-analytics-signin-v1").digest("base64url");
}

function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function signedIn() {
  const pw = password();
  if (!pw) return true;
  const c = cookies().get(COOKIE)?.value;
  return Boolean(c) && same(c!, ticket(pw));
}

export async function ownerState() {
  const ok = signedIn();
  return { claimed: passwordRequired(), isOwner: ok, code: null as string | null };
}

/** Throws unless this browser is signed in (or no password is set). */
export async function requireOwner() {
  if (!signedIn()) throw new Error("Sign in first: open the Sign in page and type the dashboard password.");
}

/** Checks the password and, if right, keeps this browser signed in. */
export async function signInWithPassword(input: string) {
  const pw = password();
  if (!pw) return true;
  if (!same(sha256(input.trim()), sha256(pw))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return false;
  }
  cookies().set(COOKIE, ticket(pw), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: MAX_AGE });
  return true;
}

export async function signOut() {
  cookies().delete(COOKIE);
}
