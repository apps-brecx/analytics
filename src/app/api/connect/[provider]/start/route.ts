// Connect button: send the browser to the platform's sign-in page.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { token } from "@/lib/connect/crypto";
import { origin } from "@/lib/connect/origin";
import { requireEditor } from "@/lib/connect/owner";
import { authorizeUrl, pkcePair, provider, type ProviderId } from "@/lib/connect/providers";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { provider: string } }) {
  const p = provider(params.provider);
  const base = origin();
  const back = (msg: string) => NextResponse.redirect(`${base}/connections?err=${encodeURIComponent(msg)}#${params.provider}`, 303);
  if (!p?.oauth) return back("Unknown platform");
  try {
    await requireEditor();
    const state = token(16);
    const opts = { httpOnly: true, secure: base.startsWith("https"), sameSite: "lax" as const, path: "/", maxAge: 600 };
    cookies().set(`sa_oauth_${p.id}`, state, opts);
    const pk = pkcePair();
    if (p.id === "klaviyo") cookies().set(`sa_pkce_${p.id}`, pk.verifier, opts);
    return NextResponse.redirect(await authorizeUrl(p.id as ProviderId, base, state, pk.challenge), 303);
  } catch (e) {
    return back((e as Error).message);
  }
}
