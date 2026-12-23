import { NextResponse } from "next/server";
import { ingest, validBatch } from "@/lib/collector";
import { clientIp, normalIp } from "@/lib/internal-traffic";

export const dynamic = "force-dynamic";

const ALLOWED = (process.env.PIXEL_ORIGINS || "https://syruvia.com,https://www.syruvia.com,https://syruvia.myshopify.com,https://1afd15-57.myshopify.com,https://checkout.syruvia.com,https://shop.app").split(",");
const COOKIE = "_sa_vid";
const COOKIE_DOMAIN = process.env.PIXEL_COOKIE_DOMAIN || ".syruvia.com";

function cors(origin: string | null) {
  const ok = origin && (ALLOWED.includes(origin) || /^https:\/\/[a-z0-9-]+\.syruvia\.com$/.test(origin) || /\.shopifypreview\.com$/.test(origin) || origin === "null");
  return {
    "access-control-allow-origin": ok ? origin! : ALLOWED[0],
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    vary: "origin",
  };
}

/** A place name our Cloudflare route put in a header (percent-encoded, since headers can't hold accents). */
function said(req: Request, name: string): string | null {
  try { return decodeURIComponent(req.headers.get(name) ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80) || null; } catch { return null; }
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: cors(req.headers.get("origin")) });
}

/** Pixel events. Body is JSON sent as text/plain (sendBeacon) to avoid CORS preflight. */
export async function POST(req: Request) {
  const headers = cors(req.headers.get("origin"));
  const text = await req.text();
  if (text.length > 200_000) return new NextResponse("too large", { status: 413, headers });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return new NextResponse("bad json", { status: 400, headers }); }
  if (!validBatch(body)) return new NextResponse("bad batch", { status: 400, headers });
  try {
    const r = await ingest(body, {
      ua: req.headers.get("user-agent") ?? "",
      // Through our worker on syruvia.com/sv/, the shopper's country comes in x-sa-country
      // (Cloudflare's own header would name the worker's location).
      country: req.headers.get("x-sa-country") ?? req.headers.get("cf-ipcountry") ?? req.headers.get("x-vercel-ip-country") ?? null,
      region: said(req, "x-sa-region") ?? req.headers.get("x-vercel-ip-country-region") ?? null,
      city: said(req, "x-sa-city"), network: said(req, "x-sa-network"),
      // Real only when the page sent straight to our server: through the store's route (which adds
      // x-sa-country) it is the route's own address, shared by everyone,
      // and the shopper's comes in x-sa-ip. Never stored, only its keyed hash (lib/signal-match.ts).
      ip: req.headers.get("x-sa-country") ? normalIp(req.headers.get("x-sa-ip") ?? "") : clientIp(req.headers),
    });
    const res = NextResponse.json(r, { headers });
    // Sent straight here from a page on the store's own site: the cookie is renewed only by the
    // send that goes through the store's route (Safari would cap one set from here at 7 days).
    if (body.nc === 1) return res;
    // Server-set first-party cookie, renewed on every visit (browsers cap any cookie at 400 days).
    // Served from t.syruvia.com, Safari caps it at 7 days between visits (different network than
    // the store). Served through syruvia.com/sv/ (our Cloudflare worker) it is the store's own
    // site and Safari keeps it. Backup copies and identity links recover visitors either way.
    // When the browser found our earlier ID in a backup copy, that ID goes back in the cookie.
    const prev = body.e.map((e) => (e.t === "link" && e.p ? (e.p as Record<string, unknown>).prev : null)).find((p) => typeof p === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(p)) as string | undefined;
    res.cookies.set(COOKIE, prev ?? body.v, { domain: process.env.NODE_ENV === "production" ? COOKIE_DOMAIN : undefined, path: "/", maxAge: 60 * 60 * 24 * 395, sameSite: "lax", secure: process.env.NODE_ENV === "production", httpOnly: false });
    return res;
  } catch (e) {
    console.error("collect", e);
    return new NextResponse("error", { status: 500, headers });
  }
}
