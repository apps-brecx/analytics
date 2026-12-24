// Raw rrweb events for one session, for optional visual inspection. Typed text is starred and account pages are left out;
// only the owner's player shows them.
import { NextResponse } from "next/server";
import { denyBot } from "@/lib/bot/auth";
import { botLimit, busy } from "@/lib/bot/limit";
import { sessionEventsJson } from "@/lib/site/replay";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const ID = /^[A-Za-z0-9_-]{8,64}$/;

async function handle(req: Request, { params }: { params: { id: string } }) {
  if (!ID.test(params.id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  const json = await sessionEventsJson(params.id, { hideTyped: true });
  if (!json) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return new Response(json, { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
}

/** Token first (a wrong token never waits in line), then one of a few turns: see lib/bot/limit.ts. */
export async function GET(req: Request, ctx: { params: { id: string } }) {
  const denied = denyBot(req);
  if (denied) return denied;
  return (await botLimit.run(() => handle(req, ctx))) ?? busy();
}
