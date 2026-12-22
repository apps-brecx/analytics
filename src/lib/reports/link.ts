// Read-only report links for people outside the team: password hashing and the cookie that remembers a correct one.
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const hashLinkPassword = (pw: string) => { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(pw, salt, 32).toString("hex")}`; };

export function checkLinkPassword(stored: string, pw: string): boolean {
  const [salt, h] = stored.split(":");
  if (!salt || !h) return false;
  const got = scryptSync(pw, salt, 32), want = Buffer.from(h, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

const secret = () => process.env.CONNECTIONS_SECRET ?? "dev";
/** Cookie value proving this browser typed the link's current password (changes when the password changes). */
export const linkPass = (token: string, stored: string) => createHmac("sha256", secret()).update(`${token}:${stored}`).digest("base64url").slice(0, 32);
export const linkCookie = (token: string) => `sa_rl_${token.slice(0, 12)}`;
