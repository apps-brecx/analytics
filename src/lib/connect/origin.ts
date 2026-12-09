import { headers } from "next/headers";

/** The address the browser used (analytics.syruvia.com in production). APP_URL overrides. */
export function origin(): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto")?.split(",")[0] || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
