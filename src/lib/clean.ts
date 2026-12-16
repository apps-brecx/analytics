// Text from outside (shoppers' links and browsers, Shopify, ad platforms, email tools) can hold characters the
// database refuses to store: a NUL ("\u0000", e.g. from "%00" in a link) or half of an emoji (a lone UTF-16
// surrogate). One such character used to make the whole write fail, so a visit, an event batch or an order was lost.
// Every database write goes through cleanDeep (see db.ts), which drops those characters and keeps everything else.

// eslint-disable-next-line no-control-regex
const BAD = /[\u0000\uD800-\uDFFF]/;

/** The text without NUL characters and with any half-emoji replaced, so Postgres always accepts it. */
export function cleanText(s: string): string {
  if (!BAD.test(s)) return s;
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u0000/g, "").toWellFormed();
}

const plain = (x: object) => { const p = Object.getPrototypeOf(x); return p === Object.prototype || p === null; };

/** cleanText applied to every string inside plain objects and arrays. Dates, numbers, Buffers and Decimals pass as they are. */
export function cleanDeep<T>(x: T, depth = 0): T {
  if (typeof x === "string") return cleanText(x) as T;
  if (!x || typeof x !== "object" || depth > 40) return x;
  if (Array.isArray(x)) {
    let out: unknown[] | null = null;
    for (let i = 0; i < x.length; i++) {
      const v = cleanDeep(x[i], depth + 1);
      if (v !== x[i]) { out ??= x.slice(); out[i] = v; }
    }
    return (out ?? x) as T;
  }
  if (!plain(x)) return x;
  let out: Record<string, unknown> | null = null;
  for (const k of Object.keys(x)) {
    const v0 = (x as Record<string, unknown>)[k], v = cleanDeep(v0, depth + 1);
    const k2 = cleanText(k);
    if (v !== v0 || k2 !== k) { out ??= { ...(x as Record<string, unknown>) }; if (k2 !== k) delete out[k]; out[k2] = v; }
  }
  return (out ?? x) as T;
}

/** A money amount from outside that fits the database's money columns (12 digits, 2 decimals); anything else is null. */
export function moneyOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || Math.abs(n) >= 1e10) return null;
  return Math.round(n * 100) / 100;
}

/** decodeURIComponent that never throws: a link with a stray "%" (like "Save 30%") is shown as it is. */
export function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}
