// "Continue with Google": send the browser to Google. Google sends it back to /api/connect/google/callback.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { token } from "@/lib/connect/crypto";
import { origin } from "@/lib/connect/origin";
import { SIGNIN_STATE_COOKIE, googleSigninUrl } from "@/lib/signin";
import { cleanEmail, safeNext } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const base = origin();
  const q = new URL(req.url).searchParams;
  const next = safeNext(q.get("next"));
  try {
    const state = token(16);
    const opts = { httpOnly: true, secure: base.startsWith("https"), sameSite: "lax" as const, path: "/", maxAge: 600 };
    cookies().set(SIGNIN_STATE_COOKIE, `${state}|${next}`, opts);
    return NextResponse.redirect(await googleSigninUrl(base, state, cleanEmail(q.get("hint")) || undefined), 303);
  } catch (e) {
    return NextResponse.redirect(`${base}/signin?err=${encodeURIComponent((e as Error).message)}&next=${encodeURIComponent(next)}`, 303);
  }
}
