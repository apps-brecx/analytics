import Link from "next/link";
import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { FilterBar } from "./FilterBar";
import { AutoRefresh } from "./AutoRefresh";
import { NavIcon } from "./shell/NavIcon";
import { AskButton } from "./shell/AskButton";
import { GlobalSearch } from "./search/GlobalSearch";
import { freshness, type Fresh } from "@/lib/live/freshness";

type Item = [href: string, label: string, icon: string];
/** The side menu, in groups. Website health keeps its own sub-tabs; Recordings is listed on its own because it is used daily. */
export const NAV_GROUPS: [string, Item[]][] = [
  ["Analytics", [["/", "Summary", "summary"], ["/live", "Live", "live"], ["/attribution", "Attribution", "attribution"], ["/journeys", "Journeys", "journeys"],
    ["/products", "Products", "products"], ["/customers", "Customers and LTV", "customers"], ["/creative", "Creative", "creative"], ["/email", "Email and SMS", "email"], ["/insights", "Insights", "insights"]]],
  ["Website", [["/site", "Website health", "site"], ["/site/sessions", "Recordings", "recordings"]]],
  ["Data", [["/costs", "Costs", "costs"], ["/health", "Data health", "health"], ["/connections", "Connections", "connections"], ["/settings", "Settings", "settings"]]],
];
export const NAV: [string, string][] = NAV_GROUPS.flatMap(([, items]) => items.map(([h, l]) => [h, l] as [string, string]));
const ATTR_PAGES = new Set(["/", "/attribution", "/journeys", "/creative", "/email", "/customers"]);
// Pages that re-read their numbers every minute while open (Live has its own faster refresh; pages with forms are left alone).
const AUTO_REFRESH = new Set(["/", "/attribution", "/journeys", "/funnel", "/products", "/customers", "/creative", "/email", "/health"]);
const DOT: Record<Fresh["state"], string> = { live: "var(--st-good)", ok: "var(--st-good)", late: "var(--st-warn)", failed: "var(--st-critical)" };

/** One dot per source: "live" or its age; amber when overdue; red when the last try failed. Hover for detail. */
function FreshnessStrip({ items }: { items: Fresh[] }) {
  return (
    <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      <span className="muted">Last sync</span>
      {items.map((f) => (
        <span key={f.key} title={`${f.label}: ${f.at ? `updated ${ago(f.at)}` : "nothing yet"}. ${f.note}.`} className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: DOT[f.state] }} aria-hidden />
          <span className="text-[var(--text-primary)]">{f.label}</span>
          <span className={f.state === "failed" ? "font-medium text-[var(--bad-text)]" : ""}>{f.state === "failed" ? "failed" : f.state === "live" ? "live" : f.at ? ago(f.at) : "–"}</span>
        </span>
      ))}
    </span>
  );
}

type SP = Record<string, string | string[] | undefined>;

/** Which menu item a page belongs to: the most specific href that the page's path starts with. */
function activeHref(path: string) {
  if (path === "/funnel") return "/site";
  const all = NAV.map(([h]) => h).filter((h) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`)));
  return all.sort((a, b) => b.length - a.length)[0] ?? path;
}

export async function Shell({ path, sp, children }: { path: string; sp: SP; children: React.ReactNode }) {
  const f = await getFilters(sp);
  const [sets, demo, last] = await Promise.all([
    prisma.channelSet.findMany({ orderBy: { name: "asc" } }),
    prisma.setting.findUnique({ where: { key: "demo_data" } }),
    freshness(),
  ]);
  const synced = last.length ? <FreshnessStrip items={last} /> : "Not synced yet";
  const on = activeHref(path);
  return (
    <div className="flex min-h-screen">
      <div className="sb hidden w-56 shrink-0 md:block">
      <nav className="sticky top-0 flex h-screen flex-col overflow-y-auto px-2 pb-5 pt-3" aria-label="Pages">
        <Link href="/" className="mb-1 flex items-center gap-2 px-2.5 pb-2 text-[var(--sb-active-text)]">
          <span className="grid h-5 w-5 place-items-center rounded bg-[var(--accent)] text-[12px] font-bold text-white" aria-hidden>S</span>
          <span className="text-sm font-semibold">Syruvia Analytics</span>
        </Link>
        <div className="mb-1 px-1"><GlobalSearch pages={NAV} compact /></div>
        {NAV_GROUPS.map(([group, items]) => (
          <div key={group}>
            <div className="group">{group}</div>
            {items.map(([href, label, icon]) => (
              <Link key={href} href={href} className={`item ${on === href ? "on" : ""}`} aria-current={on === href ? "page" : undefined}><NavIcon name={icon} />{label}</Link>
            ))}
          </div>
        ))}
      </nav>
      </div>
      <div className="min-w-0 flex-1">
        {demo?.value === true && <div className="border-b border-[color-mix(in_srgb,var(--st-warn)_45%,var(--border))] bg-[color-mix(in_srgb,var(--st-warn)_10%,var(--surface-1))] px-6 py-1.5 text-xs">Sample data: these numbers are made up so the pages can be checked. They are replaced when the real Shopify sync runs.</div>}
        <div className="border-b border-[var(--border)] bg-[var(--surface-1)] px-4 py-2 md:hidden"><GlobalSearch pages={NAV} /></div>
        <FilterBar preset={f.preset} range={f.range} compare={f.compare} compareRange={f.compareRange} today={f.today} model={f.model} window={f.window}
          channels={f.allChannels} sets={sets} showAttribution={ATTR_PAGES.has(path)} synced={synced} right={<AskButton />} />
        {AUTO_REFRESH.has(path) && <AutoRefresh seconds={60} />}
        <main className="space-y-4 px-4 py-4 sm:px-6">{children}</main>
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
