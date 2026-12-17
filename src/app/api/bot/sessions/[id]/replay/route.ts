// Raw rrweb events for one session, for optional visual inspection. Same payload the owner's player uses.
import { NextResponse } from "next/server";
import { denyBot } from "@/lib/bot/auth";
import { sessionEventsJson } from "@/lib/site/replay";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const ID = /^[A-Za-z0-9_-]{8,64}$/;

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const denied = denyBot(req);
  if (denied) return denied;
  if (!ID.test(params.id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  const json = await sessionEventsJson(params.id);
  if (!json) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return new Response(json, { headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
}
