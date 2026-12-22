// Shared checks for the reports API: same site, may view the dashboard, and the dates/channels in a request.
import { NextResponse } from "next/server";
import { z } from "zod";
import { canView } from "../users";
import { isDayKey } from "../days";
import { prisma } from "../db";

export function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  return !origin || !host || new URL(origin).host === host;
}

const Day = z.string().refine(isDayKey);
export const RangeZ = z.object({ from: Day, to: Day, until: z.string().datetime().optional() }).refine((r) => r.from <= r.to);
export const CtxZ = z.object({ range: RangeZ, compare: RangeZ.nullish(), channels: z.array(z.string().max(80)).max(100) });

export async function guard(req: Request): Promise<NextResponse | null> {
  if (!sameSite(req)) return NextResponse.json({ error: "Wrong origin." }, { status: 403 });
  if (!(await canView())) return NextResponse.json({ error: "Sign in first." }, { status: 403 });
  return null;
}

/** Only real sales channel keys. */
export async function realChannels(keys: string[]) {
  if (!keys.length) return [];
  const known = new Set((await prisma.salesChannel.findMany({ where: { key: { in: keys } }, select: { key: true } })).map((c) => c.key));
  return keys.filter((k) => known.has(k));
}

export const json = (v: unknown, status = 200) => NextResponse.json(v, { status, headers: { "cache-control": "no-store" } });
