import Link from "next/link";
import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { FilterBar } from "./FilterBar";

export const NAV: [string, string][] = [
  ["/", "Summary"], ["/live", "Live"], ["/attribution", "Attribution"], ["/journeys", "Journeys"], ["/site", "Website health"],
  ["/insights", "AI insights"], ["/products", "Products"], ["/customers", "Customers & LTV"], ["/creative", "Creative"], ["/email", "Email & SMS"],
  ["/costs", "Costs"], ["/health", "Data health"], ["/connections", "Connections"], ["/settings", "Settings"],
];
const ATTR_PAGES = new Set(["/", "/attribution", "/journeys", "/creative", "/email", "/customers"]);

type SP = Record<string, string | string[] | undefined>;

export async function Shell({ path, sp, children }: { path: string; sp: SP; children: React.ReactNode }) {
  const f = await getFilters(sp);
  const [sets, demo, last] = await Promise.all([
    prisma.channelSet.findMany({ orderBy: { name: "asc" } }),
    prisma.setting.findUnique({ where: { key: "demo_data" } }),
    prisma.syncStatus.findFirst({ where: { source: "shopify-orders" } }),
  ]);
  const synced = last?.ranAt ? `Shopify synced ${ago(last.ranAt)}` : "Not synced yet";
  return (
    <div className="flex min-h-screen">
      <nav className="sticky top-0 hidden h-screen w-52 shrink-0 flex-col gap-0.5 border-r border-[var(--border)] bg-[var(--surface-1)] p-3 md:flex" aria-label="Pages">
        <div className="mb-4 px-2 pt-1 text-sm font-semibold tracking-tight">Syruvia Analytics</div>
        {NAV.map(([href, label]) => (
          <Link key={href} href={href} className={`rounded-md px-2 py-1.5 text-sm ${path === href || (href === "/site" && path === "/funnel") ? "bg-[var(--grid)] font-medium" : "muted hover:bg-[var(--grid)]"}`}>{label}</Link>
        ))}
      </nav>
      <div className="min-w-0 flex-1">
        {demo?.value === true && <div className="bg-[#fbb315]/25 px-6 py-1.5 text-xs">Demo data: these numbers are made up so the pages can be checked. They disappear when the real Shopify sync runs.</div>}
        <FilterBar preset={f.preset} from={f.range.from} to={f.range.to} compare={f.compare} model={f.model} window={f.window}
          channels={f.allChannels} sets={sets} showAttribution={ATTR_PAGES.has(path)} synced={synced} />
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
