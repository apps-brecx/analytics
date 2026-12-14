import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { FilterBar } from "./FilterBar";
import { AutoRefresh } from "./AutoRefresh";
import { cookies } from "next/headers";
import { SideMenu } from "./shell/SideMenu";
import { SB_COOKIE, readSideMenu } from "./shell/sideMenuState";
import { SyncStatus } from "./shell/SyncStatus";
import { UserMenu } from "./shell/UserMenu";
import { currentUser, signinRequired } from "@/lib/users";
import { redirect } from "next/navigation";
import { GlobalSearch } from "./search/GlobalSearch";
import { freshness } from "@/lib/live/freshness";
import { ORDER_MAP_VERSION } from "@/lib/integrations/shopify";

type Item = [href: string, label: string, icon: string];
/** The side menu, in groups. Website health keeps its own sub-tabs; Recordings is listed on its own because it is used daily. */
export const NAV_GROUPS: [string, Item[]][] = [
  ["Analytics", [["/", "Summary", "summary"], ["/live", "Live", "live"], ["/attribution", "Attribution", "attribution"], ["/marketing", "Channels", "channels"], ["/journeys", "Journeys", "journeys"],
    ["/products", "Products", "products"], ["/customers", "Customers and LTV", "customers"], ["/creative", "Creative", "creative"], ["/email", "Email and SMS", "email"], ["/insights", "Insights", "insights"]]],
  ["Website", [["/site", "Website health", "site"], ["/site/sessions", "Recordings", "recordings"]]],
  ["Data", [["/costs", "Costs", "costs"], ["/health", "Data health", "health"], ["/tracking", "Tracking", "tracking"], ["/added", "What tracking added", "tracking"], ["/connections", "Connections", "connections"], ["/ad-signals", "Ad signals", "attribution"], ["/settings", "Settings", "settings"]]],
];
export const NAV: [string, string][] = NAV_GROUPS.flatMap(([, items]) => items.map(([h, l]) => [h, l] as [string, string]));
const ATTR_PAGES = new Set(["/", "/attribution", "/marketing", "/journeys", "/creative", "/email", "/customers"]);
// Pages that re-read their numbers every minute while open (Live has its own faster refresh; pages with forms are left alone).
const AUTO_REFRESH = new Set(["/", "/attribution", "/marketing", "/journeys", "/funnel", "/products", "/customers", "/creative", "/email", "/health"]);

type SP = Record<string, string | string[] | undefined>;

/** Which menu item a page belongs to: the most specific href that the page's path starts with. */
function activeHref(path: string) {
  if (path === "/funnel") return "/site";
  const all = NAV.map(([h]) => h).filter((h) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`)));
  return all.sort((a, b) => b.length - a.length)[0] ?? path;
}

export async function Shell({ path, sp, children }: { path: string; sp: SP; children: React.ReactNode }) {
  const [me, required] = await Promise.all([currentUser(), signinRequired()]);
  if (required && !me) redirect(`/signin?next=${encodeURIComponent(path)}`);
  const f = await getFilters(sp);
  const [sets, demo, last, reread] = await Promise.all([
    prisma.channelSet.findMany({ orderBy: { name: "asc" } }),
    prisma.setting.findUnique({ where: { key: "demo_data" } }),
    freshness(),
    rereadState(),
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
        {reread && <div className="border-b border-[color-mix(in_srgb,var(--st-warn)_45%,var(--border))] bg-[color-mix(in_srgb,var(--st-warn)_10%,var(--surface-1))] px-6 py-1.5 text-xs" role="status">
          <b>Sales figures are still updating.</b> Every order is being read again from Shopify with corrected math, newest first ({reread.pct}% done).{" "}
          {reread.since ? <>Orders placed since <b>{reread.since}</b> are done. Sales, returns and profit for earlier dates (Summary, Products, Customers, Attribution, order pages) may still show the old figures.</> : <>Until it finishes, sales, returns and profit may still show the old figures.</>}
        </div>}
        <div className="sticky top-0 z-30">
          <FilterBar preset={f.preset} range={f.range} compare={f.compare} compareRange={f.compareRange} today={f.today} model={f.model} window={f.window}
            channels={f.allChannels} sets={sets} showAttribution={ATTR_PAGES.has(path)}
            lead={<div className="hdr-search"><GlobalSearch pages={NAV} compact /></div>} trail={<><span className="hidden sm:inline-flex">{synced}</span><UserMenu me={me} /></>} userId={me?.id ?? null} />
        </div>
        {AUTO_REFRESH.has(path) && <AutoRefresh seconds={60} />}
        <main className="space-y-4 px-4 py-4 sm:px-6">{children}</main>
      </div>
    </div>
  );
}

/** While the scheduled job re-reads every order after a change to the money math, say how far it has got.
 *  The re-read goes newest first by Shopify's update time, so every order placed after its place is done. */
async function rereadState(): Promise<{ since: string | null; pct: number } | null> {
  const [mv, place] = await Promise.all([
    prisma.setting.findUnique({ where: { key: "orders_map_version" } }),
    prisma.setting.findUnique({ where: { key: "orders_remap" } }),
  ]);
  if (!mv || mv.value === ORDER_MAP_VERSION) return null; // first load has not finished, or nothing to re-read
  const p = place?.value as { v?: number; cursor?: string } | null;
  const at = p?.v === ORDER_MAP_VERSION && p.cursor ? new Date(p.cursor) : null;
  if (!at || isNaN(at.getTime())) return { since: null, pct: 0 };
  const [{ done, all }] = await prisma.$queryRaw<{ done: number; all: number }[]>`
    SELECT COUNT(*) FILTER (WHERE "processedAt" >= ${at})::int AS done, COUNT(*)::int AS "all" FROM "Order"`;
  const since = at.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" });
  return { since, pct: all ? Math.min(99, Math.floor((done / all) * 100)) : 0 };
}

export function ago(d: Date) {
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
