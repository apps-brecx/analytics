// Saved single-visit and several-visit breakdowns. Read-only.
import { NextResponse } from "next/server";
import { denyBot } from "@/lib/bot/auth";
import { listBotAnalyses, parseAnalysisQuery } from "@/lib/bot/read";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const denied = denyBot(req);
  if (denied) return denied;
  const parsed = parseAnalysisQuery(new URL(req.url));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const body = await listBotAnalyses(parsed.value);
  return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
}
