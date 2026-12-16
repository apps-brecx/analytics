// Reads one several-visits breakdown, so its page can wait for it to finish.
import { NextResponse } from "next/server";
import { ownerState } from "@/lib/connect/owner";
import { getGroup } from "@/lib/site/group-analysis";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!/^[a-z0-9]{8,40}$/i.test(params.id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  if (!(await ownerState()).isOwner) return NextResponse.json({ error: "Sign in." }, { status: 403 });
  const g = await getGroup(params.id);
  if (!g) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ status: g.status, error: g.error }, { headers: { "cache-control": "no-store" } });
}
