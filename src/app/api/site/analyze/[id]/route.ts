// Visit breakdowns. GET reads the saved one (and whether a new one can be run from this browser);
// POST runs one. Each run costs money on the store's Claude account, so it only happens when a
// person presses the button, and it counts toward the same daily allowance as the Ask panel.
import { NextResponse } from "next/server";
import { aiEnabled } from "@/lib/ai";
import { ownerState } from "@/lib/connect/owner";
import { addUsage, DAILY_LIMIT, usageToday } from "@/lib/chat/usage";
import { analyzeVisit, getAnalysis } from "@/lib/site/analysis";
import { currentUser } from "@/lib/users";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const STALE_MS = 4 * 60_000; // a run that has said nothing for this long is treated as dead

function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return !origin || !host || new URL(origin).host === host;
}

async function state() {
  const [owner, enabled, used] = await Promise.all([ownerState(), aiEnabled(), usageToday()]);
  return { canRun: owner.isOwner, enabled, left: Math.max(0, DAILY_LIMIT - used.questions) };
}

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  // Same sign-in check as POST and the other /api/site/* reads (ownerState().isOwner, which is canView()).
  const s = await state();
  if (!s.canRun) return NextResponse.json({ error: "Sign in." }, { status: 403 });
  if (!ID.test(params.id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  const analysis = await getAnalysis(params.id);
  return NextResponse.json({ analysis, ...s }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  if (!sameSite(req)) return NextResponse.json({ message: "Wrong origin." }, { status: 403 });
  if (!ID.test(params.id)) return NextResponse.json({ message: "Bad id." }, { status: 400 });
  const s = await state();
  if (!s.canRun) return NextResponse.json({ message: "Sign in to analyze visits." }, { status: 403 });
  if (!s.enabled) return NextResponse.json({ message: "Analyzing visits needs the Claude API key. Add it on the Connections page.", setup: true }, { status: 409 });
  if (s.left <= 0) return NextResponse.json({ message: `Today's limit of ${DAILY_LIMIT} AI questions and breakdowns is used up. It resets at midnight.` }, { status: 429 });
  const have = await getAnalysis(params.id);
  if (have?.status === "running" && Date.now() - new Date(have.updatedAt).getTime() < STALE_MS) return NextResponse.json({ analysis: have, ...s }, { status: 202 });

  await addUsage({ questions: 1, analyses: 1 });
  const me = await currentUser().catch(() => null);
  // Not tied to the request: if the person closes the page, the breakdown still finishes and is saved.
  const analysis = await analyzeVisit(params.id, { requestedBy: me?.name ?? null });
  if (!analysis) return NextResponse.json({ message: "That visit was not found." }, { status: 404 });
  return NextResponse.json({ analysis, ...(await state()) });
}
