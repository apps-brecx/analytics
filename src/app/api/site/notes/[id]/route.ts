// Notes on a recorded visit: GET lists them, POST adds one ({ text, at? }), DELETE ?note=<id> removes one.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { canView, currentUser } from "@/lib/users";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{8,64}$/;

function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return !origin || !host || new URL(origin).host === host;
}
const shape = (n: { id: string; text: string; at: Date | null; author: string | null; createdAt: Date }) => ({ id: n.id, text: n.text, at: n.at?.toISOString() ?? null, author: n.author, createdAt: n.createdAt.toISOString() });

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  if (!ID.test(params.id)) return NextResponse.json({ error: "Bad id." }, { status: 400 });
  if (!(await canView())) return NextResponse.json({ error: "Sign in." }, { status: 403 });
  const notes = await prisma.sessionNote.findMany({ where: { sessionId: params.id }, orderBy: { createdAt: "asc" }, take: 200 });
  return NextResponse.json({ notes: notes.map(shape) }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  if (!sameSite(req)) return NextResponse.json({ message: "Wrong origin." }, { status: 403 });
  if (!ID.test(params.id)) return NextResponse.json({ message: "Bad id." }, { status: 400 });
  if (!(await canView())) return NextResponse.json({ message: "Sign in to add notes." }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim().slice(0, 2000);
  if (!text) return NextResponse.json({ message: "Write something first." }, { status: 400 });
  const atMs = Number(body.at);
  const at = Number.isFinite(atMs) && atMs > 1e12 && atMs < Date.now() + 86400_000 ? new Date(atMs) : null;
  const session = await prisma.webSession.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!session) return NextResponse.json({ message: "That visit is gone." }, { status: 404 });
  const user = await currentUser();
  const n = await prisma.sessionNote.create({ data: { sessionId: params.id, text, at, author: user?.name ?? null } });
  return NextResponse.json({ note: shape(n) });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  if (!sameSite(req)) return NextResponse.json({ message: "Wrong origin." }, { status: 403 });
  if (!(await canView())) return NextResponse.json({ message: "Sign in." }, { status: 403 });
  const note = new URL(req.url).searchParams.get("note") ?? "";
  await prisma.sessionNote.deleteMany({ where: { id: note, sessionId: params.id } });
  return NextResponse.json({ ok: true });
}
