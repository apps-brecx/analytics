// Who is looking at the dashboard, for personal settings such as the Summary layout.
// Until user accounts exist this is a random id kept in a cookie, so each browser has its own settings.
// When accounts land, return the signed-in user's id here (falling back to the browser id).
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";

const COOKIE = "sa_viewer";
const MAX_AGE = 60 * 60 * 24 * 400; // the longest browsers allow
const VALID = /^[A-Za-z0-9_-]{16,40}$/;

/** The current viewer's id, or null if this browser has never saved a personal setting. */
export async function viewerId(): Promise<string | null> {
  const v = cookies().get(COOKIE)?.value;
  return v && VALID.test(v) ? `b_${v}` : null;
}

/** The current viewer's id, creating one for this browser if needed. Only call from a server action. */
export async function ensureViewerId(): Promise<string> {
  const have = await viewerId();
  if (have) return have;
  const v = randomBytes(18).toString("base64url");
  cookies().set(COOKIE, v, { maxAge: MAX_AGE, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  return `b_${v}`;
}
