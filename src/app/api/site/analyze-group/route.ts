// Starts one breakdown across several recorded visits (Recordings tick boxes or a saved list).
// Costs money on the store's Claude account, so it runs only when a person presses the button,
// and it counts toward the same daily allowance as the Ask panel and single-visit breakdowns.
import { NextResponse } from "next/server";
import { z } from "zod";
import { aiEnabled } from "@/lib/ai";
import { addUsage, DAILY_LIMIT, usageToday } from "@/lib/chat/usage";
import { ownerState } from "@/lib/connect/owner";
import { openList } from "@/lib/lists";
import { GROUP_MAX, GROUP_MIN, startGroup } from "@/lib/site/group-analysis";
import { currentUser } from "@/lib/users";
import { viewerId } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Body = z.object({ ids: z.array(z.string().regex(/^[A-Za-z0-9_-]{8,64}$/)).min(1).max(200), listId: z.string().max(40).nullish() });

function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return !origin || !host || new URL(origin).host === host;
}

export async function POST(req: Request) {
  if (!sameSite(req)) return NextResponse.json({ message: "Wrong origin." }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "Pick the recordings to analyze." }, { status: 400 });
  const ids = [...new Set(parsed.data.ids)];
  if (ids.length < GROUP_MIN) return NextResponse.json({ message: `Pick at least ${GROUP_MIN} recordings.` }, { status: 400 });
  if (ids.length > GROUP_MAX) return NextResponse.json({ message: `Pick up to ${GROUP_MAX} recordings at a time.` }, { status: 400 });
  const [owner, enabled, used] = await Promise.all([ownerState(), aiEnabled(), usageToday()]);
  if (!owner.isOwner) return NextResponse.json({ message: "Sign in to analyze visits." }, { status: 403 });
  if (!enabled) return NextResponse.json({ message: "Analyzing visits needs the Claude API key. Add it on the Connections page." }, { status: 409 });
  if (used.questions >= DAILY_LIMIT) return NextResponse.json({ message: `Today's limit of ${DAILY_LIMIT} AI questions and breakdowns is used up. It resets at midnight.` }, { status: 429 });
  const list = parsed.data.listId ? await openList(parsed.data.listId, await viewerId()) : null;
  await addUsage({ questions: 1, analyses: 1 });
  const me = await currentUser().catch(() => null);
  const id = await startGroup(ids, { listId: list?.id ?? null, requestedBy: me?.name ?? null });
  return NextResponse.json({ id });
}
