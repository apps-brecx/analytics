// Read-only session list for the Grok bot. Cookie sign-in is not accepted; see lib/bot/auth.ts.
import { NextResponse } from "next/server";
import { denyBot } from "@/lib/bot/auth";
import { listBotSessions, parseSessionQuery } from "@/lib/bot/read";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const denied = denyBot(req);
  if (denied) return denied;
  const parsed = parseSessionQuery(new URL(req.url));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = await listBotSessions(parsed.value);
  return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}
