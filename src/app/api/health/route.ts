import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Render's health check (5 s timeout; a miss restarts the server). It answers as long as the server
 * itself answers. The database ping is reported but never fails the check: when the database is merely
 * busy (heavy queries holding every connection), a restart only drops every shopper's tracking send
 * for a minute, and when it is down a restart doesn't bring it back.
 */
export async function GET() {
  const db = await Promise.race([
    prisma.$queryRaw`SELECT 1`.then(() => "ok", () => "error"),
    new Promise<string>((r) => setTimeout(() => r("slow"), 2_000)),
  ]);
  return NextResponse.json({ ok: true, db }, { headers: { "cache-control": "no-store" } });
}
