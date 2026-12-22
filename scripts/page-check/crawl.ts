// The page check: opens every page and every read-only API of a running dashboard with many filter combinations and
// awkward addresses, and fails if any answers with a server error. Run it against a local build with demo data and
// hostile.ts loaded:  BASE=http://localhost:3000 npx tsx scripts/page-check/crawl.ts
import { prisma } from "../../src/lib/db";
import { LOOK_VIEWER, ids, pages } from "./addresses";

const BASE = (process.env.BASE || "http://localhost:3000").replace(/\/$/, "");
const FILTERS = [
  "", "?range=today", "?range=yesterday", "?range=7d", "?range=90d", "?range=custom&from=2026-01-01&to=2026-12-31",
  "?ch=", "?ch=online_store", "?ch=does_not_exist", "?compare=previous_year", "?compare=none", "?model=first_click&window=7",
  "?range=bogus&from=2026-13-45&to=x&window=abc&model=nope&ch=%E0%A4%A", "?q=%25&page=999&sort=nope&device=mobile",
];
const APIS = [
  "/api/live", "/api/live?ch=online_store", "/api/search?q=%25", "/api/search?q=%F0%9F%8E%81", "/api/search?q=" + "x".repeat(500), "/api/health",
  "/api/site/heat?path=/&device=desktop", "/api/site/heat?path=%E0%A4%A", "/api/site/snapshot?path=/&device=mobile", "/api/site/snapshot?path=%",
  "/api/site/replay/hostilesession1", "/api/site/replay/%E0%A4%A", "/api/me/dates",
];

async function get(path: string): Promise<{ status: number; error: string | null }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(BASE + path, { headers: { cookie: `sa_viewer=${LOOK_VIEWER}` }, redirect: "manual", signal: AbortSignal.timeout(120_000) });
      const text = r.status >= 500 || r.headers.get("content-type")?.includes("html") ? await r.text() : "";
      // A page that fails after it started streaming still answers 200; the failure is in the page as an error digest.
      const marker = /Application error: a (server|client)-side exception|data-page-error="1"|data-dgst="(?!NEXT_)[^"]*"|digest\\?":\\?"(?!NEXT_)/.exec(text);
      return { status: r.status, error: r.status >= 500 ? `HTTP ${r.status}` : marker ? "error page shown" : null };
    } catch (e) {
      if (attempt < 1) continue;
      return { status: 0, error: (e as Error).message };
    }
  }
}

async function main() {
  const all = pages(), recs = await ids(), urls: string[] = [];
  for (const p of all) {
    const dyn = p.match(/^\/(.+\[[^\]]+\])$/);
    if (dyn) { for (const id of recs[dyn[1]] ?? ["does-not-exist"]) urls.push(p.replace(/\[[^\]]+\]/, id), `${p.replace(/\[[^\]]+\]/, id)}?range=7d`); continue; }
    for (const f of FILTERS) urls.push(p + f);
  }
  urls.push(...APIS);
  const failed: string[] = [];
  let done = 0;
  // A few at a time, like a person with several tabs open.
  const queue = [...urls];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let u = queue.shift(); u !== undefined; u = queue.shift()) {
      const r = await get(u);
      done++;
      if (r.error) { failed.push(`${u} -> ${r.error}`); console.log(`FAIL ${u} -> ${r.error}`); }
    }
  }));
  console.log(`${done} addresses opened (${all.length} pages, ${APIS.length} APIs); ${failed.length} failed`);
  await prisma.$disconnect();
  if (failed.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
