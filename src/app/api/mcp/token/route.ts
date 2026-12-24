import { OAuthError, refresh, swapCode } from "@/lib/mcp/access";
import { form, json, oauthFail, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const q = await form(req);
    if (q.grant_type === "authorization_code") return json(await swapCode(q));
    if (q.grant_type === "refresh_token") return json(await refresh(q));
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  } catch (e) { return oauthFail(e); }
}
export const OPTIONS = preflight;
