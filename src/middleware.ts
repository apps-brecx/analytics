import { NextResponse, type NextRequest } from "next/server";
import { STORE_PATHS, turnAway } from "@/lib/bot-ua";

// Tells the root layout which page is being asked for, so the sign-in check can run on the server
// BEFORE anything is sent (see app/layout.tsx). Always overwritten here, so a browser can't fake it.
// Not run for API routes or static files: none of them use the layout.
// On the storefront tracking paths it only turns away bots that name themselves (lib/bot-ua.ts).
export function middleware(req: NextRequest) {
  if (STORE_PATHS.has(req.nextUrl.pathname)) {
    const away = turnAway(req.nextUrl.pathname, req.headers.get("user-agent"), req.headers.has("x-sa-country"));
    if (away === "script") return new NextResponse("", { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store", vary: "user-agent" } });
    if (away) return new NextResponse(null, { status: 204, headers: { "cache-control": "no-store", "access-control-allow-origin": req.headers.get("origin") ?? "*", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type", vary: "origin" } });
    return NextResponse.next();
  }
  const headers = new Headers(req.headers);
  headers.set("x-sa-path", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/sv/:path*", "/p.js", "/rec.js", "/api/collect", "/api/rec", "/((?!api/|sv/|_next/|fonts/|rec\\.js|p\\.js|rec-core\\.js|checkout-pixel\\.js|favicon\\.ico|apple-icon\\.png|icon-[\\w-]+\\.png|sw\\.js|offline\\.html|app/|manifest\\.webmanifest).*)"] };
