// Play-by-play of the recording, plus the visit dossier the breakdown sends to Claude.
import { NextResponse } from "next/server";
import { denyBot } from "@/lib/bot/auth";
import { botLimit, busy } from "@/lib/bot/limit";
import { recordingDigest, visitDossier } from "@/lib/site/analysis";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

const ID = /^[A-Za-z0-9_-]{8,64}$/;

async function handle(req: Request, { params }: { params: { id: string } }) {
  if (!ID.test(params.id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  const [digest, dossier] = await Promise.all([recordingDigest(params.id), visitDossier(params.id)]);
  if (!dossier) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({
    sessionId: params.id,
    digest: digest ? { text: digest.text, pages: digest.pages } : null,
    dossier: {
      text: dossier.text,
      sizes: dossier.sizes,
      visitorId: dossier.visitorId,
      recorded: dossier.recorded,
      startedAt: new Date(dossier.start).toISOString(),
    },
  }, { headers: { "cache-control": "no-store" } });
}

/** Token first (a wrong token never waits in line), then one of a few turns: see lib/bot/limit.ts. */
export async function GET(req: Request, ctx: { params: { id: string } }) {
  const denied = denyBot(req);
  if (denied) return denied;
  return (await botLimit.run(() => handle(req, ctx))) ?? busy();
}
