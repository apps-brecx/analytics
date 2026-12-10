// Shared pieces for the website health pages.
import { Prisma } from "@prisma/client";
import { STORE_TZ } from "../tz";

/** Real people only: known bots out, plus one-page visits from unrecognised browsers that never interacted (scrapers). */
export const HUMAN = Prisma.sql`NOT s."isBot" AND NOT (COALESCE(s.browser, 'Other') = 'Other' AND s."engagedMs" = 0 AND s.pageviews <= 1)`;

/** Store-zone day of a UTC timestamp column. */
export const dayOf = (col: Prisma.Sql) => Prisma.sql`to_char((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM-DD')`;

export type Device = "all" | "mobile" | "desktop";
export const deviceOf = (v: string | null | undefined): Device => (v === "mobile" || v === "desktop" ? v : "all");
export const deviceSql = (d: Device) => (d === "mobile" ? Prisma.sql`AND s.device IN ('mobile','tablet')` : d === "desktop" ? Prisma.sql`AND s.device = 'desktop'` : Prisma.empty);

export const PAGE_TYPE = Prisma.sql`CASE
  WHEN e.path = '/' THEN 'Home'
  WHEN e.path LIKE '/products/%' OR e.path LIKE '/collections/%/products/%' THEN 'Product page'
  WHEN e.path LIKE '/collections%' THEN 'Collection'
  WHEN e.path LIKE '/cart%' THEN 'Cart'
  WHEN e.path LIKE '/search%' THEN 'Search'
  WHEN e.path LIKE '/account%' THEN 'Account'
  WHEN e.path LIKE '/pages/%' THEN initcap(replace(split_part(e.path, '/', 3), '-', ' '))
  WHEN e.path LIKE '/blogs/%' THEN 'Blog'
  WHEN e.path LIKE '/policies/%' THEN 'Policies'
  ELSE 'Other' END`;

export const n = (v: unknown) => (v == null ? 0 : Number(v));
export const rate = (a: number, b: number) => (b ? a / b : 0);

/** A short, stable, human-friendly name for an anonymous visitor id. */
const ADJ = ["Amber", "Brisk", "Calm", "Clever", "Cosy", "Dapper", "Eager", "Gentle", "Golden", "Happy", "Jolly", "Keen", "Lively", "Lucky", "Mellow", "Merry", "Nimble", "Plucky", "Quiet", "Rosy", "Sunny", "Swift", "Tidy", "Witty"];
const NOUN = ["Badger", "Bison", "Crane", "Dolphin", "Falcon", "Finch", "Fox", "Gecko", "Heron", "Ibis", "Koala", "Lark", "Lynx", "Magpie", "Marten", "Otter", "Owl", "Panda", "Puffin", "Robin", "Seal", "Swan", "Tern", "Wren"];
export function visitorName(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `${ADJ[h % ADJ.length]} ${NOUN[(h >>> 8) % NOUN.length]} ${id.slice(-3).toUpperCase()}`;
}
export function flag(country: string | null | undefined): string {
  if (!country || !/^[A-Z]{2}$/.test(country) || country === "XX" || country === "T1") return "🌐";
  return String.fromCodePoint(...[...country].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
export function dur(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
export function clock(d: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
}
export function timeOnly(d: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, hour: "numeric", minute: "2-digit", second: "2-digit" }).format(d);
}

export type Outcome = "purchased" | "checkout" | "cart" | "product" | "browsed" | "bounced";
export function outcomeOf(s: { maxStep: number; orderId?: string | null; pageviews: number; engagedMs: number }): Outcome {
  if (s.orderId || s.maxStep >= 10) return "purchased";
  if (s.maxStep >= 6) return "checkout";
  if (s.maxStep >= 4) return "cart";
  if (s.pageviews <= 1 && s.engagedMs < 10_000) return "bounced";
  if (s.maxStep >= 3) return "product";
  return "browsed";
}
export const OUTCOME: Record<Outcome, { label: string; color: string }> = {
  purchased: { label: "Purchased", color: "var(--st-good)" },
  checkout: { label: "Left at checkout", color: "var(--st-critical)" },
  cart: { label: "Left with a cart", color: "var(--st-serious)" },
  product: { label: "Viewed products", color: "var(--series-1)" },
  browsed: { label: "Browsed", color: "var(--series-7)" },
  bounced: { label: "Bounced", color: "var(--text-secondary)" },
};

/** How a click target is shown to a person: its text when it has some, else a readable element name. */
export function elementLabel(text: string | null | undefined, el: string | null | undefined): string {
  const t = (text ?? "").trim();
  const e = el ?? "element";
  const tag = e.split(/[#.]/)[0];
  if (t) return `${tag === "img" ? "Image " : ""}“${t.length > 42 ? `${t.slice(0, 40)}…` : t}”`;
  const NAMES: Record<string, string> = { img: "Image", a: "Link", button: "Button", span: "Label", div: "Block", p: "Paragraph", li: "List item", svg: "Icon", path: "Icon", h1: "Heading", h2: "Heading", h3: "Heading", input: "Field", summary: "Expandable row", video: "Video", checkout_button: "Checkout button" };
  const rest = e.slice(tag.length).replace(/^[#.]/, "");
  return `${NAMES[tag] ?? tag}${rest ? ` (${rest.slice(0, 28)})` : ""}`;
}
