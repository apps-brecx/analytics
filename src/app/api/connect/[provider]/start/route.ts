// Connect button: send the browser to the platform's sign-in page.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { token } from "@/lib/connect/crypto";
import { origin } from "@/lib/connect/origin";
import { requireOwner } from "@/lib/connect/owner";
import { authorizeUrl, provider, type ProviderId } from "@/lib/connect/providers";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { provider: string } }) {
  const p = provider(params.provider);
  const base = origin();
  const back = (msg: string) => NextResponse.redirect(`${base}/connections?err=${encodeURIComponent(msg)}#${params.provider}`, 303);
  if (!p?.oauth) return back("Unknown platform");
  try {
    await requireOwner();
    const state = token(16);
    cookies().set(`sa_oauth_${p.id}`, state, { httpOnly: true, secure: base.startsWith("https"), sameSite: "lax", path: "/", maxAge: 600 });
    return NextResponse.redirect(await authorizeUrl(p.id as ProviderId, base, state), 303);
  } catch (e) {
    return back((e as Error).message);
  }
}
