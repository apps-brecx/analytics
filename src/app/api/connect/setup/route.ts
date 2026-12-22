// One-time machine setup: lets a setup script hand an app's credentials straight
// to the dashboard so they never pass through a chat or a person's clipboard.
// Enabled only while SETUP_TOKEN is set in the environment (Meilech approved 2026-12-10).
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getConn, saveConn } from "@/lib/connect/store";
import { check, provider, type ProviderId } from "@/lib/connect/providers";

export const dynamic = "force-dynamic";
const ALLOWED = new Set(["clientId", "clientSecret", "configId", "developerToken", "loginCustomerId", "apiKey", "url"]);

export async function POST(req: Request) {
  const want = process.env.SETUP_TOKEN || "";
  const got = req.headers.get("x-setup-token") || "";
  if (want.length < 24 || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) return NextResponse.json({ ok: false }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { provider?: string; secrets?: Record<string, unknown> } | null;
  if (!body?.secrets) return NextResponse.json({ ok: false, error: "bad request" }, { status: 400 });
  const secrets: Record<string, string> = {};
  for (const [k, v] of Object.entries(body.secrets)) if (ALLOWED.has(k) && typeof v === "string" && v.trim() && v.length < 500) secrets[k] = v.trim();
  if (!Object.keys(secrets).length) return NextResponse.json({ ok: false, error: "nothing to save" }, { status: 400 });
  const p = provider(body.provider ?? "");
  if (!p) return NextResponse.json({ ok: false, error: "bad request" }, { status: 400 });
  await saveConn(p.id, { secrets });
  if (p.id === "shopify" || !p.oauth) await check(p.id as ProviderId);
  const c = await getConn(p.id);
  return NextResponse.json({ ok: true, provider: p.id, saved: Object.keys(secrets), check: c.meta.check ?? null, who: c.meta.who ?? null });
}
