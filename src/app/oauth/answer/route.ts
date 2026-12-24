// Allow or Cancel on the approval page (../authorize). A plain form post and a plain redirect, not a server action:
// the browser has to end up at the app, which may be another site or a program on this computer.
import { origin } from "@/lib/connect/origin";
import { allow, backTo, readAsk } from "@/lib/mcp/access";
import { findClient } from "@/lib/mcp/clients";
import { currentSid, currentUser } from "@/lib/users";

export const dynamic = "force-dynamic";

const go = (url: string) => new Response(null, { status: 303, headers: { location: url, "cache-control": "no-store" } });

export async function POST(req: Request) {
  const base = origin();
  if (req.headers.get("origin") !== base) return new Response("Wrong origin.", { status: 403 });
  const form = await req.formData();
  const q = Object.fromEntries(new URLSearchParams(String(form.get("query") ?? "")));
  const page = `${base}/oauth/authorize?${new URLSearchParams(q)}`;
  // This always needs a signed-in person, also while the dashboard doesn't ask for sign-in. The page says what is wrong.
  const me = await currentUser(), sid = currentSid();
  if (!me || !sid || me.role !== "editor") return go(page);
  // Everything the app asked is checked again: the form came from the browser.
  const client = q.client_id ? await findClient(q.client_id) : null;
  const r = readAsk(q, client, base);
  if ("back" in r) return go(r.back);
  if ("stop" in r || !client) return go(page);
  if (form.get("no")) return go(backTo(r.ask.redirectUri, base, { error: "access_denied" }, r.ask.state));
  const code = await allow(r.ask, client, { id: me.id, sid }, base);
  return go(backTo(r.ask.redirectUri, base, { code }, r.ask.state));
}
