// An app without a public page about itself registers here first. Nothing is stored: what it said travels, signed, in
// the client id it gets back.
import { OAuthError } from "@/lib/mcp/access";
import { parseRegistration } from "@/lib/mcp/clients";
import { json, oauthFail, preflight } from "@/lib/mcp/http";
import { clientToken } from "@/lib/mcp/tokens";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const text = await req.text();
    if (text.length > 10_000) throw new OAuthError("invalid_client_metadata", "Too long.");
    let client;
    try { client = parseRegistration(JSON.parse(text)); } catch (e) { throw new OAuthError("invalid_redirect_uri", e instanceof SyntaxError ? "Send JSON." : (e as Error).message); }
    const id = clientToken(client);
    // It travels in web addresses and a cookie during sign-in, which have room for about this much.
    if (id.length > 1500) throw new OAuthError("invalid_redirect_uri", "Too many redirect addresses.");
    return json({ client_id: id, client_name: client.name, redirect_uris: client.redirects, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }, 201);
  } catch (e) { return oauthFail(e); }
}
export const OPTIONS = preflight;
