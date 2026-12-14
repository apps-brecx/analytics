import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { shopifyCreds } from "@/lib/connect/creds";
import { enqueueOrder } from "@/lib/live/queue";
import { live } from "@/lib/live/state";
import { checkoutIdentity, orderIdOf } from "@/lib/live/webhooks";
import { hashEmail, hashPhone, linkVisitor } from "@/lib/identity";
import { trackingConfig } from "@/lib/tracking-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function signing() {
  if (live.hmacSecret && Date.now() - live.hmacSecret.at < 300_000) return live.hmacSecret;
  const c = await shopifyCreds();
  live.hmacSecret = { secret: c.clientSecret, shop: c.shop, at: Date.now() };
  return live.hmacSecret;
}

/**
 * Shopify webhooks: orders, edits, cancellations, refunds, transactions.
 * The signature is checked against the app's client secret, the order is
 * queued, and Shopify gets its answer straight away (it wants one within 5 seconds).
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const { secret, shop } = await signing();
  const sent = req.headers.get("x-shopify-hmac-sha256") || "";
  if (!secret || !sent) return new NextResponse("unauthorized", { status: 401 });
  const want = createHmac("sha256", secret).update(raw, "utf8").digest();
  const got = Buffer.from(sent, "base64");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new NextResponse("unauthorized", { status: 401 });
  if ((req.headers.get("x-shopify-shop-domain") || "") !== shop) return new NextResponse("wrong shop", { status: 401 });

  const topic = req.headers.get("x-shopify-topic") || "";
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(raw); } catch { return new NextResponse("bad json", { status: 400 }); }
  if (topic.startsWith("checkouts/")) {
    const c = checkoutIdentity(body);
    if (c.visitorId && (await trackingConfig()).shopifyCheckouts) void linkVisitor(c.visitorId, [
      c.email ? { kind: "email", value: hashEmail(c.email)! } : null,
      c.phone ? { kind: "phone", value: hashPhone(c.phone) ?? "" } : null,
      c.customerId ? { kind: "customer", value: c.customerId } : null,
    ]).catch((e) => console.error("[identity] checkout", (e as Error).message));
    return NextResponse.json({ ok: true });
  }
  const id = orderIdOf(topic, body);
  if (id) enqueueOrder(id, topic);
  return NextResponse.json({ ok: true });
}
