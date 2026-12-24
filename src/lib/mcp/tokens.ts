// The keys an AI app holds. All are signed with CONNECTIONS_SECRET and name a row in AiApp, so deleting that row
// (Disconnect) ends every key at once, and nothing usable is stored.
//
//   client id  "sa1.<details>.<signature>": what an app told /api/mcp/register, carried by the app itself, so strangers
//              registering fill no table.
//   access     "saa.<AiApp id>.<expires>.<signature>": one hour.
//   refresh    "sar.<AiApp id>.<number>.<signature>": each use moves the number on by one.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const ACCESS_SECONDS = 60 * 60;

function key(): Buffer {
  const s = process.env.CONNECTIONS_SECRET || (process.env.NODE_ENV === "production" ? "" : "dev-only-connections-secret");
  if (!s) throw new Error("CONNECTIONS_SECRET is not set");
  return createHash("sha256").update(`ai-apps-v1:${s}`).digest();
}
const sign = (body: string) => `${body}.${createHmac("sha256", key()).update(body).digest("base64url")}`;

/** The parts of a signed value of this kind, or null when it isn't ours. */
function parts(v: string, kind: string, count: number): string[] | null {
  const p = v.split(".");
  if (p.length !== count + 2 || p[0] !== kind) return null;
  const want = Buffer.from(sign(p.slice(0, -1).join("."))), got = Buffer.from(v);
  return want.length === got.length && timingSafeEqual(want, got) ? p.slice(1, -1) : null;
}

export const accessToken = (id: string, now = Date.now()) => sign(`saa.${id}.${Math.floor(now / 1000) + ACCESS_SECONDS}`);
export function readAccess(v: string, now = Date.now()): string | null {
  const p = parts(v, "saa", 2);
  return p && Number(p[1]) * 1000 > now ? p[0] : null;
}

export const refreshToken = (id: string, n: number) => sign(`sar.${id}.${n}`);
export function readRefresh(v: string): { id: string; n: number } | null {
  const p = parts(v, "sar", 2);
  return p ? { id: p[0], n: Number(p[1]) } : null;
}

export type Client = { name: string; redirects: string[] };
export const clientToken = (c: Client) => sign(`sa1.${Buffer.from(JSON.stringify([c.name, c.redirects])).toString("base64url")}`);
export function readClient(v: string): Client | null {
  const p = parts(v, "sa1", 1);
  if (!p) return null;
  const [name, redirects] = JSON.parse(Buffer.from(p[0], "base64url").toString("utf8"));
  return { name, redirects };
}

/** PKCE, S256 only. */
export const pkceOk = (verifier: string, challenge: string) => /^[\w.~-]{43,128}$/.test(verifier) && createHash("sha256").update(verifier).digest("base64url") === challenge;
