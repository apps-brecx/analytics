/** The live store. Paths we keep ("/products/x") are pages on it. */
export const STORE_ORIGIN = "https://syruvia.com";

/** A full web address for a stored path or URL: paths get the store in front; full addresses stay as they are. */
export function fullUrl(u: string | null | undefined): string | null {
  const s = (u ?? "").trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return `https:${s}`;
  if (s.startsWith("/")) return `${STORE_ORIGIN}${s}`;
  // "www.google.com/..." or "syruvia.com/x": a host without the scheme
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$|\?)/i.test(s)) return `https://${s}`;
  return null;
}
