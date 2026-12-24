// Letting an AI app in, and checking it on every request.
//
// It works like signing in with Google, the other way round: the app sends the person to /oauth/authorize, they are
// signed in to the dashboard as always and press Allow, and the app gets keys of its own (lib/mcp/tokens.ts). Those
// keys can only read, only through /mcp, and only while the person who allowed it still has the Editor level in Brecx:
// viewers may not send data out of the dashboard.
import { randomBytes } from "node:crypto";
import type { AiApp } from "@prisma/client";
import { sha256 } from "../connect/crypto";
import { prisma } from "../db";
import { personLevel } from "../users";
import { redirectListed, redirectPlace } from "./clients";
import { ACCESS_SECONDS, accessToken, pkceOk, readAccess, readRefresh, refreshToken, type Client } from "./tokens";

export const SCOPE = "read";
export const resourceOf = (origin: string) => `${origin}/mcp`;

const CODE_MS = 5 * 60_000;
/** A refresh token just used once still works this long: the answer may have been lost, or two windows asked at once. */
const RETRY_MS = 10 * 60_000;
/** An app nobody has used for this long has to be allowed again. */
const IDLE_MS = 180 * 86400_000;

export class OAuthError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export type Ask = { clientId: string; redirectUri: string; challenge: string; state: string | null };

/**
 * Check what an app sent to the approval page. `stop`: say it on the page, since the address to go back to can't be
 * trusted. `back`: the app can be told.
 */
export function readAsk(q: Record<string, string | undefined>, client: Client | null, origin: string): { ask: Ask } | { stop: string } | { back: string } {
  const redirectUri = q.redirect_uri ?? "";
  if (!q.client_id) return { stop: "This page opens from an AI app when you connect it. Start from the app." };
  if (!client) return { stop: "The app that sent you here couldn't be checked. Try connecting again from the app." };
  if (!redirectListed(redirectUri, client.redirects)) return { stop: "The app asked to send you back to an address it isn't registered for, so nothing was shared." };
  const state = q.state ?? null;
  const no = (code: string, text: string) => ({ back: backTo(redirectUri, origin, { error: code, error_description: text }, state) });
  if (q.response_type !== "code") return no("unsupported_response_type", "Only response_type=code is supported.");
  if (q.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(q.code_challenge ?? "")) return no("invalid_request", "PKCE with S256 is required.");
  if (q.resource && q.resource.replace(/\/$/, "") !== resourceOf(origin)) return no("invalid_target", `The resource must be ${resourceOf(origin)}.`);
  return { ask: { clientId: q.client_id, redirectUri, challenge: q.code_challenge!, state } };
}

/** The address that takes the browser back to the app. */
export function backTo(redirectUri: string, origin: string, answer: Record<string, string>, state: string | null): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries({ ...answer, ...(state !== null ? { state } : {}), iss: origin })) u.searchParams.set(k, v);
  return u.href;
}

/** The person pressed Allow: note it and make the one-time code. */
export async function allow(ask: Ask, client: Client, who: { id: string; sid: string }, origin: string): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  const now = Date.now();
  await prisma.aiApp.deleteMany({ where: { OR: [{ connectedAt: null, codeExpiresAt: { lt: new Date(now) } }, { connectedAt: { not: null }, refreshedAt: { lt: new Date(now - IDLE_MS) } }] } });
  await prisma.aiApp.create({ data: {
    personId: who.id, sid: who.sid, clientId: ask.clientId, name: client.name, host: redirectPlace(ask.redirectUri), redirectUri: ask.redirectUri,
    resource: resourceOf(origin), challenge: ask.challenge, codeHash: sha256(code), codeExpiresAt: new Date(now + CODE_MS),
  } });
  return code;
}

export type Keys = { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string };
const keys = (id: string, n: number): Keys => ({ access_token: accessToken(id), token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refreshToken(id, n), scope: SCOPE });
const refused = (why: string) => new OAuthError("invalid_grant", why);

/** Is the person who allowed this app still allowed to share data? */
const stillAllowed = async (a: AiApp) => (await personLevel(a.personId, a.createdAt, a.sid)) === "editor";

export async function swapCode(q: Record<string, string>): Promise<Keys> {
  const a = q.code ? await prisma.aiApp.findUnique({ where: { codeHash: sha256(q.code) } }) : null;
  if (!a) throw refused("Unknown or expired code.");
  if (a.clientId !== q.client_id || a.redirectUri !== q.redirect_uri || !pkceOk(q.code_verifier ?? "", a.challenge)) throw refused("The code belongs to another request.");
  if (q.resource && q.resource.replace(/\/$/, "") !== a.resource) throw new OAuthError("invalid_target", "Wrong resource.");
  if (a.connectedAt) { // used twice: someone else has it
    await prisma.aiApp.deleteMany({ where: { id: a.id } });
    throw refused("This code was already used.");
  }
  if (a.codeExpiresAt < new Date() || !(await stillAllowed(a))) throw refused("Unknown or expired code.");
  const now = new Date();
  const won = await prisma.aiApp.updateMany({ where: { id: a.id, connectedAt: null }, data: { connectedAt: now, refreshedAt: now } });
  if (!won.count) throw refused("This code was already used.");
  return keys(a.id, 0);
}

export async function refresh(q: Record<string, string>): Promise<Keys> {
  const t = readRefresh(q.refresh_token ?? "");
  const a = t && await prisma.aiApp.findUnique({ where: { id: t.id } });
  if (!t || !a || !a.connectedAt || !a.refreshedAt || (q.client_id && q.client_id !== a.clientId)) throw refused("This app is no longer connected.");
  if (q.resource && q.resource.replace(/\/$/, "") !== a.resource) throw new OAuthError("invalid_target", "Wrong resource.");
  if (Date.now() - a.refreshedAt.getTime() > IDLE_MS) throw refused("Not used for too long.");
  if (!(await stillAllowed(a))) throw refused("The person who connected this app no longer has access.");
  if (t.n === a.refreshN) {
    const won = await prisma.aiApp.updateMany({ where: { id: a.id, refreshN: t.n }, data: { refreshN: t.n + 1, refreshedAt: new Date() } });
    if (won.count) return keys(a.id, t.n + 1);
    a.refreshN = t.n + 1; a.refreshedAt = new Date(); // another request moved it on just now
  }
  if (t.n === a.refreshN - 1 && Date.now() - a.refreshedAt.getTime() < RETRY_MS) return keys(a.id, a.refreshN);
  await prisma.aiApp.deleteMany({ where: { id: a.id } }); // an old key came back: someone may have a copy
  throw refused("This key was already used, so the app was disconnected.");
}

/** The connected app behind a request to /mcp, or null. */
export async function appFor(req: Request, origin: string): Promise<AiApp | null> {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const id = token && readAccess(token);
  if (!id) return null;
  const a = await prisma.aiApp.findUnique({ where: { id } });
  return a && a.connectedAt && a.resource === resourceOf(origin) && (await stillAllowed(a)) ? a : null;
}

/** The app gives its keys back. */
export async function revoke(token: string) {
  const id = readRefresh(token)?.id ?? readAccess(token);
  if (id) await prisma.aiApp.deleteMany({ where: { id } });
}
