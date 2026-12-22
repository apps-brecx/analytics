// The platform sends the browser back here after sign-in.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { origin } from "@/lib/connect/origin";
import { requireEditor } from "@/lib/connect/owner";
import { finishOAuth, provider, type ProviderId } from "@/lib/connect/providers";
import { MAILER_STATE_COOKIE, SIGNIN_STATE_COOKIE, finishMailer, googleSigninEmail } from "@/lib/signin";
import { safeNext, startSession } from "@/lib/users";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { provider: string } }) {
  const p = provider(params.provider);
  const base = origin();
  const go = (q: string) => NextResponse.redirect(`${base}/connections?${q}#${params.provider}`, 303);
  if (!p?.oauth) return go(`err=${encodeURIComponent("Unknown platform")}`);
  const qs = new URL(req.url).searchParams;
  const jar = cookies();
  // The same Google return address also serves "Continue with Google" and "Connect a mailbox" (Settings > People).
  if (p.id === "google") {
    const signin = jar.get(SIGNIN_STATE_COOKIE)?.value, mailer = jar.get(MAILER_STATE_COOKIE)?.value;
    const state = qs.get("state") ?? "";
    if (signin && state && signin.split("|")[0] === state) {
      jar.delete(SIGNIN_STATE_COOKIE);
      const next = safeNext(signin.split("|").slice(1).join("|"));
      const back = (err: string) => NextResponse.redirect(`${base}/signin?err=${encodeURIComponent(err.slice(0, 300))}&next=${encodeURIComponent(next)}`, 303);
      if (qs.get("error")) return back(qs.get("error") === "access_denied" ? "Google sign-in was cancelled." : `Google said: ${qs.get("error")}`);
      try {
        const email = await googleSigninEmail(base, qs.get("code") ?? "");
        const person = await prisma.teamMember.findUnique({ where: { email } });
        if (!person) return back(`${email} isn't on the dashboard's list of people. Ask to be added in Settings > People.`);
        await startSession(person.id);
        return NextResponse.redirect(`${base}${next}`, 303);
      } catch (e) {
        return back((e as Error).message);
      }
    }
    if (mailer && state && mailer === state) {
      jar.delete(MAILER_STATE_COOKIE);
      const back = (q: string) => NextResponse.redirect(`${base}/settings?${q}#people`, 303);
      try {
        if (qs.get("error")) throw new Error(qs.get("error") === "access_denied" ? "Cancelled." : `Google said: ${qs.get("error")}`);
        await requireEditor();
        await finishMailer(base, qs.get("code") ?? "");
        return back("mailer_ok=1");
      } catch (e) {
        return back(`mailer_err=${encodeURIComponent((e as Error).message.slice(0, 300))}`);
      }
    }
  }
  const want = jar.get(`sa_oauth_${p.id}`)?.value;
  const verifier = jar.get(`sa_pkce_${p.id}`)?.value ?? "";
  jar.delete(`sa_oauth_${p.id}`);
  jar.delete(`sa_pkce_${p.id}`);
  try {
    if (!want || qs.get("state") !== want) throw new Error("The sign-in took too long or came from another browser. Press Connect again.");
    await requireEditor();
    await finishOAuth(p.id as ProviderId, qs, base, verifier);
    return go(`ok=${p.id}`);
  } catch (e) {
    return go(`err=${encodeURIComponent((e as Error).message.slice(0, 300))}`);
  }
}
