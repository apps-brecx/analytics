import { NextResponse, type NextRequest } from "next/server";

// Tells the root layout which page is being asked for, so the sign-in check can run on the server
// BEFORE anything is sent (see app/layout.tsx). Always overwritten here, so a browser can't fake it.
// Not run for the storefront tracking paths, API routes or static files: none of them use the layout.
export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-sa-path", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!api/|sv/|_next/|fonts/|rec\\.js|p\\.js|rec-core\\.js|checkout-pixel\\.js|favicon\\.ico|apple-icon\\.png|icon-[\\w-]+\\.png|sw\\.js|offline\\.html|app/|manifest\\.webmanifest).*)"] };
