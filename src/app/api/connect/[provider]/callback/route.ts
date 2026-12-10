// The platform sends the browser back here after sign-in.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { origin } from "@/lib/connect/origin";
import { requireOwner } from "@/lib/connect/owner";
import { finishOAuth, provider, type ProviderId } from "@/lib/connect/providers";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { provider: string } }) {
  const p = provider(params.provider);
  const base = origin();
  const go = (q: string) => NextResponse.redirect(`${base}/connections?${q}#${params.provider}`, 303);
  if (!p?.oauth) return go(`err=${encodeURIComponent("Unknown platform")}`);
  const qs = new URL(req.url).searchParams;
  const jar = cookies();
  const want = jar.get(`sa_oauth_${p.id}`)?.value;
  const verifier = jar.get(`sa_pkce_${p.id}`)?.value ?? "";
  jar.delete(`sa_oauth_${p.id}`);
  jar.delete(`sa_pkce_${p.id}`);
  try {
    if (!want || qs.get("state") !== want) throw new Error("The sign-in took too long or came from another browser. Press Connect again.");
    await requireOwner();
    await finishOAuth(p.id as ProviderId, qs, base, verifier);
    return go(`ok=${p.id}`);
  } catch (e) {
    return go(`err=${encodeURIComponent((e as Error).message.slice(0, 300))}`);
  }
}
