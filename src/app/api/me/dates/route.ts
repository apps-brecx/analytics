// Keeps the signed-in person's last picked dates on the server, so a browser they have not used yet starts with them.
// (Each browser also keeps its own copy in a cookie, which wins on that browser.)
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { cleanDates, currentUser } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const me = await currentUser();
  if (!me) return NextResponse.json({ ok: false });
  const body = await req.json().catch(() => null);
  const value = body && typeof body === "object" ? cleanDates(body as Record<string, unknown>) : "";
  if (!value) return NextResponse.json({ ok: false });
  const key = `user:${me.id}:dates`;
  await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  return NextResponse.json({ ok: true });
}
