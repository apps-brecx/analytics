// Read-only session list for the Grok bot. Cookie sign-in is not accepted; see lib/bot/auth.ts.
import { NextResponse } from "next/server";
import { denyBot } from "@/lib/bot/auth";
import { botLimit, busy } from "@/lib/bot/limit";
import { listBotSessions, parseSessionQuery } from "@/lib/bot/read";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(req: Request) {
  const parsed = parseSessionQuery(new URL(req.url));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = await listBotSessions(parsed.value);
  return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}

/** Token first (a wrong token never waits in line), then one of a few turns: see lib/bot/limit.ts. */
export async function GET(req: Request) {
  const denied = denyBot(req);
  if (denied) return denied;
  return (await botLimit.run(() => handle(req))) ?? busy();
}
