// Answers for the addresses AI apps call directly. Browser-based apps call them from their own site, so they carry
// CORS headers; none of them reads the dashboard's cookies.
import { OAuthError } from "./access";

export const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id", "access-control-expose-headers": "www-authenticate, mcp-protocol-version", "access-control-max-age": "86400" };

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...CORS, "cache-control": "no-store", ...headers } });
export const preflight = () => new Response(null, { status: 204, headers: CORS });

export function oauthFail(e: unknown) {
  if (e instanceof OAuthError) return json({ error: e.code, error_description: e.message }, 400);
  console.error("[mcp] oauth", (e as Error).message);
  return json({ error: "server_error", error_description: "Something went wrong here. Try again." }, 500);
}

/** A form post (what OAuth uses), small ones only. */
export async function form(req: Request): Promise<Record<string, string>> {
  const text = await req.text();
  if (text.length > 10_000) throw new OAuthError("invalid_request", "Too long.");
  return Object.fromEntries(new URLSearchParams(text));
}
