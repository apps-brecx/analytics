// Brecx sends the browser back here after sign-in.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { BRECX_STATE_COOKIE, brecxFinish, readKept } from "@/lib/brecx";
import { origin } from "@/lib/connect/origin";
import { safeNext, startBrecxSession } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const base = origin();
  const q = new URL(req.url).searchParams;
  const kept = readKept(cookies().get(BRECX_STATE_COOKIE)?.value);
  cookies().delete(BRECX_STATE_COOKIE);
  const next = safeNext(kept?.next);
  const back = (err: string, choose = false) =>
    NextResponse.redirect(`${base}/signin?err=${encodeURIComponent(err.slice(0, 300))}&next=${encodeURIComponent(next)}${choose ? "&choose=1" : ""}`, 303);
  if (!kept || q.get("state") !== kept.state) return back("The sign-in took too long or came from another browser. Try again.");
  if (q.get("error") === "access_denied") return back("Your Brecx account doesn't have Analytics. Ask a workspace admin to give it to you on the Brecx admin page.", true);
  if (q.get("error")) return back("Brecx didn't sign you in. Try again.");
  try {
    await startBrecxSession(await brecxFinish(base, q.get("code") ?? "", kept));
    return NextResponse.redirect(`${base}${next}`, 303);
  } catch (e) {
    console.error("[brecx] sign-in", (e as Error).message);
    return back((e as Error).message);
  }
}
