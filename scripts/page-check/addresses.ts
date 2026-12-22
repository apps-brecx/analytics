// Every page of the dashboard and real ids for its record pages, for the page check (crawl.ts and look.ts).
// Pages are found from src/app, so a new page is checked without anyone adding it here.
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { prisma } from "../../src/lib/db";

/** The report, saved card and share link hostile.ts adds; the card belongs to the browser with this cookie. */
export const LOOK_VIEWER = "page-check-browser-01", LOOK_REPORT = "pagecheckreport1", LOOK_CARD = "pagecheckcard1", LOOK_LINK = "page-check-link-0001";
const APP = join(__dirname, "../../src/app");

export function pages(dir = APP): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== "api") out.push(...pages(p)); }
    else if (f === "page.tsx") out.push("/" + relative(APP, dir).replace(/\\/g, "/"));
  }
  return out.map((r) => (r === "/" ? "/" : r.replace(/\/$/, "")));
}

/** Real ids for each kind of record page, plus ids that don't exist or can't be decoded. */
export async function ids(): Promise<Record<string, string[]>> {
  const one = async <T,>(f: () => Promise<T[]>, k: (x: T) => string) => (await f().catch(() => [] as T[])).map(k);
  const bad = ["does-not-exist", "%E0%A4%A", "100%25", "%"];
  return {
    "orders/[id]": [...await one(() => prisma.order.findMany({ take: 6, orderBy: { processedAt: "desc" }, select: { id: true } }), (o) => o.id), ...bad],
    "customers/[id]": [...await one(() => prisma.customer.findMany({ take: 4, select: { id: true } }), (o) => o.id), ...bad],
    "products/[id]": [...await one(() => prisma.product.findMany({ take: 3, select: { id: true } }), (o) => o.id), "hostile-product-1", ...bad],
    "ads/[id]": [...await one(() => prisma.adEntity.findMany({ take: 3, select: { id: true } }), (o) => o.id), ...bad],
    "marketing/[slug]": ["meta", "meta_paid", "google_paid", "email", "direct", "organic_search", "affiliate", ...bad],
    "site/sessions/[id]": ["hostilesession1", "hostilesession4", ...await one(() => prisma.webSession.findMany({ take: 2, orderBy: { startedAt: "desc" }, select: { id: true } }), (o) => o.id), ...bad],
    "site/visitors/[id]": ["hostilevisitor1", ...await one(() => prisma.visitor.findMany({ take: 2, select: { id: true } }), (o) => o.id), ...bad],
    "reports/[id]": [LOOK_REPORT, ...bad],
    "reports/cards/[id]": [LOOK_CARD, ...bad],
    "r/[token]": [LOOK_LINK, ...bad],
    "lists/[id]": [...await one(() => prisma.savedList.findMany({ take: 2, select: { id: true } }), (o) => String(o.id)), ...bad],
  };
}
