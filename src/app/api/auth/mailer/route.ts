// "Connect a mailbox" (Settings > People): the Gmail account that sends sign-in codes.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { token } from "@/lib/connect/crypto";
import { origin } from "@/lib/connect/origin";
import { requireEditor } from "@/lib/connect/owner";
import { MAILER_STATE_COOKIE, mailerUrl } from "@/lib/signin";

export const dynamic = "force-dynamic";

export async function GET() {
  const base = origin();
  try {
    await requireEditor();
    const state = token(16);
    cookies().set(MAILER_STATE_COOKIE, state, { httpOnly: true, secure: base.startsWith("https"), sameSite: "lax", path: "/", maxAge: 600 });
    return NextResponse.redirect(await mailerUrl(base, state), 303);
  } catch (e) {
    return NextResponse.redirect(`${base}/settings?mailer_err=${encodeURIComponent((e as Error).message)}#people`, 303);
  }
}
