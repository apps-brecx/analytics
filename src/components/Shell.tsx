import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { FilterBar } from "./FilterBar";
import { AutoRefresh } from "./AutoRefresh";
import { cookies } from "next/headers";
import { SideMenu } from "./shell/SideMenu";
import { SB_COOKIE, readSideMenu } from "./shell/sideMenuState";
import { SyncStatus } from "./shell/SyncStatus";
import { AskButton } from "./shell/AskButton";
import { GlobalSearch } from "./search/GlobalSearch";
import { freshness } from "@/lib/live/freshness";

type Item = [href: string, label: string, icon: string];
/** The side menu, in groups. Website health keeps its own sub-tabs; Recordings is listed on its own because it is used daily. */
export const NAV_GROUPS: [string, Item[]][] = [
  ["Analytics", [["/", "Summary", "summary"], ["/live", "Live", "live"], ["/attribution", "Attribution", "attribution"], ["/journeys", "Journeys", "journeys"],
    ["/products", "Products", "products"], ["/customers", "Customers and LTV", "customers"], ["/creative", "Creative", "creative"], ["/email", "Email and SMS", "email"], ["/insights", "Insights", "insights"]]],
  ["Website", [["/site", "Website health", "site"], ["/site/sessions", "Recordings", "recordings"]]],
  ["Data", [["/costs", "Costs", "costs"], ["/health", "Data health", "health"], ["/tracking", "Tracking", "tracking"], ["/connections", "Connections", "connections"], ["/ad-signals", "Ad signals", "attribution"], ["/settings", "Settings", "settings"]]],
];
export const NAV: [string, string][] = NAV_GROUPS.flatMap(([, items]) => items.map(([h, l]) => [h, l] as [string, string]));
const ATTR_PAGES = new Set(["/", "/attribution", "/journeys", "/creative", "/email", "/customers"]);
// Pages that re-read their numbers every minute while open (Live has its own faster refresh; pages with forms are left alone).
const AUTO_REFRESH = new Set(["/", "/attribution", "/journeys", "/funnel", "/products", "/customers", "/creative", "/email", "/health"]);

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
  const newest = last.reduce<Date | null>((m, x) => (x.at && (!m || x.at > m) ? x.at : m), null);
  const synced = <SyncStatus items={last.map((x) => ({ key: x.key, label: x.label, state: x.state, age: x.at ? ago(x.at) : "nothing yet", note: x.note }))} newest={newest ? ago(newest) : "–"} />;
  const on = activeHref(path);
  const menu = readSideMenu(cookies().get(SB_COOKIE)?.value);
  return (
    <div className="flex min-h-screen">
      <SideMenu groups={NAV_GROUPS} on={on} initial={menu} />
      <div className="min-w-0 flex-1">
        {demo?.value === true && <div className="border-b border-[color-mix(in_srgb,var(--st-warn)_45%,var(--border))] bg-[color-mix(in_srgb,var(--st-warn)_10%,var(--surface-1))] px-6 py-1.5 text-xs">Sample data: these numbers are made up so the pages can be checked. They are replaced when the real Shopify sync runs.</div>}
        <div className="sticky top-0 z-30">
          <div className="hdr-top">
            <div className="min-w-0 max-w-[460px] flex-1"><GlobalSearch pages={NAV} /></div>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <span className="hidden sm:inline-flex">{synced}</span>
              <AskButton />
            </div>
          </div>
          <FilterBar preset={f.preset} range={f.range} compare={f.compare} compareRange={f.compareRange} today={f.today} model={f.model} window={f.window}
            channels={f.allChannels} sets={sets} showAttribution={ATTR_PAGES.has(path)} />
        </div>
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
