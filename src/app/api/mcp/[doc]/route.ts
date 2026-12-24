// What an AI app reads to learn how to sign in. Asked for as /.well-known/... (next.config.mjs sends those here).
import { origin } from "@/lib/connect/origin";
import { resourceOf, SCOPE } from "@/lib/mcp/access";
import { json, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

export function GET(_req: Request, { params }: { params: { doc: string } }) {
  const base = origin();
  if (params.doc === "resource") return json({ resource: resourceOf(base), authorization_servers: [base], scopes_supported: [SCOPE], bearer_methods_supported: ["header"], resource_name: "Syruvia Analytics" });
  if (params.doc === "server") return json({
    issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/api/mcp/token`, registration_endpoint: `${base}/api/mcp/register`, revocation_endpoint: `${base}/api/mcp/revoke`,
    response_types_supported: ["code"], response_modes_supported: ["query"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"], revocation_endpoint_auth_methods_supported: ["none"], scopes_supported: [SCOPE],
    client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
  });
  return json({ error: "not_found" }, 404);
}
export const OPTIONS = preflight;
