// Bearer token for the read-only bot API (/api/bot/*). The dashboard's cookie sign-in is separate
// and is not accepted here. A missing ANALYTICS_BOT_TOKEN turns the API off (503) rather than
// leaving it open.
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/**
 * Compares two tokens without leaking which one is longer or where they differ.
 * Both are hashed first so timingSafeEqual always sees equal-length buffers.
 */
export function botTokenMatches(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** 503 when the API is not configured, 401 when the bearer token is missing or wrong, otherwise null. */
export function denyBot(req: Request): NextResponse | null {
  const expected = process.env.ANALYTICS_BOT_TOKEN?.trim() ?? "";
  if (!expected) return NextResponse.json({ error: "Bot API is not configured." }, { status: 503 });
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  const presented = match?.[1] ?? "";
  // Always compare, including when the header is absent, so a missing token is not a faster path.
  if (!botTokenMatches(presented, expected)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  return null;
}
