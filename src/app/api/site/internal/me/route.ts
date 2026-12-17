// This browser and the team's own visits (lib/internal-traffic.ts).
// POST: a signed-in browser's store visitor ids (our _sa_vid / _sa_vb cookies, shared across
// *.syruvia.com) are marked as the team's, with every past visit they made.
// DELETE: count this browser like a shopper again (its visits come back into the numbers).
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { currentUser } from "@/lib/users";
import { clientIp, markVisitors, unmarkVisitors } from "@/lib/internal-traffic";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{8,64}$/;

function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return !origin || !host || new URL(origin).host === host;
}
async function myVisitors(): Promise<string[]> {
  const c = cookies();
  const ids = [...new Set([c.get("_sa_vid")?.value, c.get("_sa_vb")?.value].filter((v): v is string => !!v && ID.test(v)))];
  if (!ids.length) return [];
  return (await prisma.visitor.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((v) => v.id);
}

export async function POST(req: Request) {
  if (!sameSite(req)) return NextResponse.json({ message: "Wrong origin." }, { status: 403 });
  if (!(await currentUser())) return NextResponse.json({ message: "Sign in first." }, { status: 403 });
  const ids = await myVisitors();
  const visits = await markVisitors(ids, "team");
  return NextResponse.json({ browsers: ids.length, visits, ip: clientIp(req.headers) }, { headers: { "cache-control": "no-store" } });
}

export async function DELETE(req: Request) {
  if (!sameSite(req)) return NextResponse.json({ message: "Wrong origin." }, { status: 403 });
  if (!(await currentUser())) return NextResponse.json({ message: "Sign in first." }, { status: 403 });
  const ids = await myVisitors();
  const visits = await unmarkVisitors(ids);
  return NextResponse.json({ browsers: ids.length, visits }, { headers: { "cache-control": "no-store" } });
}
