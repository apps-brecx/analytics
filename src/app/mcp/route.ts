// The address AI apps connect to: https://analytics.syruvia.com/mcp. See src/lib/mcp.
import { origin } from "@/lib/connect/origin";
import { appFor, resourceOf, SCOPE } from "@/lib/mcp/access";
import { CORS, json, preflight } from "@/lib/mcp/http";
import { mcp } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

async function handle(req: Request) {
  const base = origin();
  const app = await appFor(req, base);
  if (!app) {
    // This answer is what makes an app start the sign-in.
    const had = req.headers.has("authorization");
    return json({ error: had ? "invalid_token" : "unauthorized", error_description: "Connect this app to Syruvia Analytics first." }, 401, {
      "www-authenticate": `Bearer ${had ? 'error="invalid_token", ' : ""}resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"`,
    });
  }
  const res = await mcp.fetch(req, { authInfo: { token: "", clientId: app.clientId, scopes: [SCOPE], resource: new URL(resourceOf(base)), extra: { app: { id: app.id, name: app.name, host: app.host, personId: app.personId } } } });
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  headers.set("x-accel-buffering", "no");
  return new Response(res.body, { status: res.status, headers });
}

export { handle as GET, handle as POST, handle as DELETE };
export const OPTIONS = preflight;
