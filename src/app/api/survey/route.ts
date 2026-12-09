import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { SURVEY_OPTIONS } from "@/lib/survey";

export const dynamic = "force-dynamic";

// Called by the Shopify thank-you page extension (runs in a sandbox on
// extensions.shopifycdn.com), so any origin may post; the body is validated
// and one answer per order is kept.
const headers = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type" };

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers });
}

/** The question and options, so they can change without redeploying the extension. */
export async function GET() {
  const s = await prisma.setting.findUnique({ where: { key: "survey_question" } });
  return NextResponse.json({ question: (s?.value as string) || "How did you first hear about us?", options: SURVEY_OPTIONS.map((o) => o.answer) }, { headers });
}

export async function POST(req: Request) {
  let b: { orderId?: unknown; answer?: unknown; other?: unknown };
  try { b = await req.json(); } catch { return new NextResponse("bad json", { status: 400, headers }); }
  const id = typeof b.orderId === "string" ? b.orderId.match(/(?:OrderIdentity|Order)\/(\d+)$|^(\d+)$/) : null;
  const orderId = id?.[1] ?? id?.[2];
  const answer = typeof b.answer === "string" ? b.answer : "";
  if (!orderId || !SURVEY_OPTIONS.some((o) => o.answer === answer)) return new NextResponse("bad answer", { status: 400, headers });
  const other = answer === "Other" && typeof b.other === "string" ? b.other.trim().slice(0, 120) || null : null;
  await prisma.surveyResponse.upsert({ where: { orderId }, create: { orderId, answer, other }, update: {} });
  return NextResponse.json({ ok: true }, { headers });
}
