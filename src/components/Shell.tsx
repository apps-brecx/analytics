import Link from "next/link";
import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { FilterBar } from "./FilterBar";
import { AutoRefresh } from "./AutoRefresh";
import { GlobalSearch } from "./search/GlobalSearch";
import { freshness, type Fresh } from "@/lib/live/freshness";

export const NAV: [string, string][] = [
  ["/", "Summary"], ["/live", "Live"], ["/attribution", "Attribution"], ["/journeys", "Journeys"], ["/site", "Website health"],
  ["/insights", "AI insights"], ["/products", "Products"], ["/customers", "Customers & LTV"], ["/creative", "Creative"], ["/email", "Email & SMS"],
  ["/costs", "Costs"], ["/health", "Data health"], ["/connections", "Connections"], ["/settings", "Settings"],
];
const ATTR_PAGES = new Set(["/", "/attribution", "/journeys", "/creative", "/email", "/customers"]);
// Pages that re-read their numbers every minute while open (Live has its own faster refresh; pages with forms are left alone).
const AUTO_REFRESH = new Set(["/", "/attribution", "/journeys", "/funnel", "/products", "/customers", "/creative", "/email", "/health"]);
const DOT: Record<Fresh["state"], string> = { live: "bg-emerald-500", ok: "bg-emerald-500", late: "bg-amber-500", failed: "bg-red-500" };

/** One dot per source: green and "live" or its age; amber when overdue; red when the last try failed. Hover for detail. */
function FreshnessStrip({ items }: { items: Fresh[] }) {
  return (
    <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {items.map((f) => (
        <span key={f.key} title={`${f.label}: ${f.at ? `updated ${ago(f.at)}` : "nothing yet"}. ${f.note}.`} className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className={`inline-block h-1.5 w-1.5 rounded-full ${DOT[f.state]} ${f.state === "live" ? "animate-pulse" : ""}`} aria-hidden />
          <span>{f.label}</span>
          <span className={f.state === "failed" ? "text-[var(--bad-text)]" : ""}>{f.state === "failed" ? "failed" : f.state === "live" ? "live" : f.at ? ago(f.at) : "–"}</span>
        </span>
      ))}
    </span>
  );
}

type SP = Record<string, string | string[] | undefined>;

export async function Shell({ path, sp, children }: { path: string; sp: SP; children: React.ReactNode }) {
  const f = await getFilters(sp);
  const [sets, demo, last] = await Promise.all([
    prisma.channelSet.findMany({ orderBy: { name: "asc" } }),
    prisma.setting.findUnique({ where: { key: "demo_data" } }),
    freshness(),
  ]);
  const synced = last.length ? <FreshnessStrip items={last} /> : "Not synced yet";
  return (
    <div className="flex min-h-screen">
      <nav className="sticky top-0 hidden h-screen w-52 shrink-0 flex-col gap-0.5 border-r border-[var(--border)] bg-[var(--surface-1)] p-3 md:flex" aria-label="Pages">
        <div className="mb-3 px-2 pt-1 text-sm font-semibold tracking-tight">Syruvia Analytics</div>
        <div className="mb-3"><GlobalSearch pages={NAV} compact /></div>
        {NAV.map(([href, label]) => (
          <Link key={href} href={href} className={`rounded-md px-2 py-1.5 text-sm ${path === href || (href === "/site" && path === "/funnel") ? "bg-[var(--grid)] font-medium" : "muted hover:bg-[var(--grid)]"}`}>{label}</Link>
        ))}
      </nav>
      <div className="min-w-0 flex-1">
        {demo?.value === true && <div className="bg-[#fbb315]/25 px-6 py-1.5 text-xs">Demo data: these numbers are made up so the pages can be checked. They disappear when the real Shopify sync runs.</div>}
        <div className="border-b border-[var(--border)] px-4 py-2 md:hidden"><GlobalSearch pages={NAV} /></div>
        <FilterBar preset={f.preset} range={f.range} compare={f.compare} compareRange={f.compareRange} today={f.today} model={f.model} window={f.window}
          channels={f.allChannels} sets={sets} showAttribution={ATTR_PAGES.has(path)} synced={synced} />
        {AUTO_REFRESH.has(path) && <AutoRefresh seconds={60} />}
        <main className="space-y-6 px-6 py-5">{children}</main>
      </div>
    </div>
  );
}

export function ago(d: Date) {
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
