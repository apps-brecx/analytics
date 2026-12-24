import { revoke } from "@/lib/mcp/access";
import { form, json, oauthFail, preflight } from "@/lib/mcp/http";

export const dynamic = "force-dynamic";

/** An app that is being removed gives its keys back. Always "fine", as the standard asks. */
export async function POST(req: Request) {
  try { await revoke((await form(req)).token ?? ""); return json({}); } catch (e) { return oauthFail(e); }
}
export const OPTIONS = preflight;
