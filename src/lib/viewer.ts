// Who is looking at the dashboard, for personal settings such as the Summary layout.
// The signed-in person's id when someone is signed in (src/lib/users.ts); otherwise a random id kept in a
// cookie, so each browser that isn't signed in still has its own settings.
import { cookies } from "next/headers";
import { currentUser } from "./users";
import { randomBytes } from "node:crypto";

const COOKIE = "sa_viewer";
const MAX_AGE = 60 * 60 * 24 * 400; // the longest browsers allow
const VALID = /^[A-Za-z0-9_-]{16,40}$/;

/** The signed-in person's id, else this browser's id, or null if this browser has never saved a personal setting. */
export async function viewerId(): Promise<string | null> {
  const me = await currentUser();
  if (me) return me.id;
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
