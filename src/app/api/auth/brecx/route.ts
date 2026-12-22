// "Continue with your Brecx account", or with Google (?google=1): send the browser to Brecx, which sends it back to ./callback.
// Also the address the Brecx dashboard opens, so someone signed in there lands here signed in.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { BRECX_STATE_COOKIE, brecxStart } from "@/lib/brecx";
import { origin } from "@/lib/connect/origin";
import { safeNext } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const base = origin();
  const q = new URL(req.url).searchParams;
  const next = safeNext(q.get("next"));
  try {
    const { url, cookie } = brecxStart(base, next, q.get("choose") === "1", q.get("google") === "1");
    cookies().set(BRECX_STATE_COOKIE, cookie, { httpOnly: true, secure: base.startsWith("https"), sameSite: "lax", path: "/", maxAge: 600 });
    return NextResponse.redirect(url, 303);
  } catch (e) {
    return NextResponse.redirect(`${base}/signin?err=${encodeURIComponent((e as Error).message)}&next=${encodeURIComponent(next)}`, 303);
  }
}
