import { prisma } from "@/lib/db";
import { getFilters, qs } from "@/lib/filters";
import { FilterBar } from "./FilterBar";
import { AutoRefresh } from "./AutoRefresh";
import { cookies } from "next/headers";
import { SideMenu } from "./shell/SideMenu";
import { PhoneNav, PhoneSubs } from "./shell/PhoneNav";
import { SB_COOKIE, readSideMenu } from "./shell/sideMenuState";
import { SyncStatus } from "./shell/SyncStatus";
import { UserMenu } from "./shell/UserMenu";
import { RememberDates } from "./shell/RememberDates";
import { TeamBrowser } from "./shell/TeamBrowser";
import { BackTrail } from "./back/BackTrail";
import { currentUser, signinRequired } from "@/lib/users";
import { viewerId } from "@/lib/viewer";
import { myMenu, sideMenuKey, visible } from "@/lib/side-menu";
import { pinnedReports } from "@/lib/reports/store";
import { redirect } from "next/navigation";
import { GlobalSearch } from "./search/GlobalSearch";
import { SelectionBar } from "./lists/SelectionBar";
import { freshness } from "@/lib/live/freshness";
import { ORDER_MAP_VERSION } from "@/lib/integrations/shopify";

/** One menu section: a main page, its icon, and the pages listed under it while you are in that section. */
export type NavSection = { href: string; label: string; icon: string; subs?: [href: string, label: string][]; /** On phones, listed under More instead of the bottom bar. */ phoneMore?: boolean };
/** The side menu: the sections everyone uses (Lists last), then a smaller Setup group for whoever runs the data. Every page keeps its own address. */
export const NAV_MAIN: NavSection[] = [
  { href: "/", label: "Home", icon: "summary", subs: [["/", "Overview"], ["/live", "Live now"], ["/insights", "Alerts"]] },
  { href: "/orders", label: "Orders", icon: "orders", phoneMore: true },
  { href: "/marketing", label: "Marketing", icon: "channels", subs: [["/marketing", "Channels"], ["/creative", "Ads"], ["/email", "Email & SMS"], ["/journeys", "Customer paths"], ["/attribution", "Attribution"]] },
  { href: "/products", label: "Products", icon: "products" },
  { href: "/customers", label: "Customers", icon: "customers", subs: [["/customers", "Overview"], ["/customers/ltv", "Lifetime value"], ["/customers/reorder", "Due to reorder"], ["/customers/after", "After they buy"]] },
  { href: "/site", label: "Website", icon: "site", subs: [["/site", "Overview"], ["/site/sessions", "Recordings"], ["/site/visitors", "Visitors"], ["/site/pages", "Pages"], ["/site/heatmaps", "Heat maps"], ["/site/friction", "Problems"], ["/funnel", "Funnel details"]] },
  { href: "/lists", label: "Lists", icon: "lists", phoneMore: true },
  { href: "/reports", label: "Reports", icon: "reports", phoneMore: true },
];
export const NAV_SETUP: NavSection[] = [
  { href: "/costs", label: "Costs", icon: "costs" },
  { href: "/health", label: "Data quality", icon: "health", subs: [["/health", "Checks"], ["/tracking", "Tracking"], ["/added", "What tracking added"]] },
  { href: "/connections", label: "Connections", icon: "connections" },
  { href: "/ad-signals", label: "Ad signals", icon: "signals" },
  { href: "/settings", label: "Settings", icon: "settings" },
];
const ALL_SECTIONS = [...NAV_MAIN, ...NAV_SETUP];
/** Pages in the menu whose own filters are remembered for the next visit from the menu. */
const MENU_PAGES = ALL_SECTIONS.flatMap((s) => [s.href, ...(s.subs ?? []).map(([h]) => h)]).filter((h, i, a) => a.indexOf(h) === i);
/** The header filters every menu link carries: dates and comparison always, model and lookback as picked. */
const headerQs = (f: Awaited<ReturnType<typeof getFilters>>) => qs(f, { model: f.model, window: String(f.window) });
/** Every page in the menu, flat, for the search box: "Marketing: Ads" and so on. */
export const NAV: [string, string][] = ALL_SECTIONS.flatMap((s) => s.subs ? s.subs.map(([h, l]) => [h, l === "Overview" || l === "Checks" ? s.label : `${s.label}: ${l}`] as [string, string]) : [[s.href, s.label] as [string, string]]);
/** What a back button calls each menu page: "Live now", "Recordings", and the section's name for its first page ("Marketing"). */
const PAGE_LABELS: Record<string, string> = Object.fromEntries([
  ...ALL_SECTIONS.flatMap((s) => (s.subs ?? [[s.href, s.label]]).map(([h, l]) => [h, h === s.href ? s.label : l])),
  ["/search", "Search"],
]);
/** Pages that keep their own time span and ignore the header's dates, with what they use instead. */
const OWN_DATES: Record<string, string> = {
  "/live": "Live now always shows the last 5 or 30 minutes and today so far.",
  "/insights": "Alerts look at the last 14 days (unusual moves) and the last 7 days (leaks).",
  "/health": "Data quality looks at the last 48 hours and the last 7 days.",
  "/customers/ltv": "Lifetime value uses its own buttons: how many days after the first order, and which months of first orders.",
  "/customers/reorder": "Due to reorder looks at each customer's whole order history.",
  "/settings": "Settings don't depend on dates.", "/connections": "Connections don't depend on dates.", "/tracking": "Tracking setup doesn't depend on dates.",
  "/ad-signals": "Ad signals don't depend on dates.", "/lists": "Lists don't depend on dates.", "/search": "Search looks through everything, whatever the dates.",
};
const ATTR_PAGES = new Set(["/", "/attribution", "/marketing", "/journeys", "/creative", "/email", "/customers"]);
// Pages that re-read their numbers every minute while open (Live has its own faster refresh; pages with forms are left alone).
const AUTO_REFRESH = new Set(["/", "/attribution", "/marketing", "/journeys", "/funnel", "/products", "/customers", "/creative", "/email", "/health"]);

type SP = Record<string, string | string[] | undefined>;

/** Which menu page a path belongs to: the most specific listed href that the path starts with (order, product, customer and ad pages light up nothing). */
function activeHref(path: string) {
  const all = NAV.map(([h]) => h).filter((h) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`)));
  return all.sort((a, b) => b.length - a.length)[0] ?? path;
}

export async function Shell({ path, sp, children }: { path: string; sp: SP; children: React.ReactNode }) {
  const [me, required] = await Promise.all([currentUser(), signinRequired()]);
  if (required && !me) redirect(`/signin?next=${encodeURIComponent(path)}`);
  const f = await getFilters(sp);
  const viewer = await viewerId();
  const [sets, demo, last, reread, savedMenu] = await Promise.all([
    prisma.channelSet.findMany({ orderBy: { name: "asc" } }),
    prisma.setting.findUnique({ where: { key: "demo_data" } }),
    freshness(),
    rereadState(),
    viewer ? prisma.setting.findUnique({ where: { key: sideMenuKey(viewer) } }) : Promise.resolve(null),
  ]);
  // This person's own menu (order, hidden pages, names), else the standard one. Search and back buttons keep the standard names.
  const mine = myMenu(NAV_MAIN, NAV_SETUP, savedMenu?.value);
  // Reports this person pinned show under Reports in their menu.
  const pins = await pinnedReports(viewer);
  if (pins.length) for (const sec of mine.main) if (sec.href === "/reports") sec.subs = [{ href: "/reports", label: "All reports", hidden: false, std: "All reports" }, ...pins.map((r) => ({ href: `/reports/${r.id}`, label: r.name.slice(0, 40), hidden: false, std: r.name.slice(0, 40) }))];
  const [main, setup] = [visible(mine.main), visible(mine.setup)];
  const newest = last.reduce<Date | null>((m, x) => (x.at && (!m || x.at > m) ? x.at : m), null);
  const synced = <SyncStatus items={last.map((x) => ({ key: x.key, label: x.label, state: x.state, age: x.at ? ago(x.at) : "nothing yet", note: x.note }))} newest={newest ? ago(newest) : "–"} />;
  const on = activeHref(path);
  const menu = readSideMenu(cookies().get(SB_COOKIE)?.value);
  return (
    <div className="flex min-h-screen">
      <SideMenu main={main} setup={setup} on={on} initial={menu} mine={mine} />
      <div className="min-w-0 flex-1">
        {demo?.value === true && <div className="border-b border-[color-mix(in_srgb,var(--st-warn)_45%,var(--border))] bg-[color-mix(in_srgb,var(--st-warn)_10%,var(--surface-1))] px-6 py-1.5 text-xs">Sample data: these numbers are made up so the pages can be checked. They are replaced when the real Shopify sync runs.</div>}
        {reread && <div className="border-b border-[color-mix(in_srgb,var(--st-warn)_45%,var(--border))] bg-[color-mix(in_srgb,var(--st-warn)_10%,var(--surface-1))] px-6 py-1.5 text-xs" role="status">
          <b>Sales figures are still updating.</b> Every order is being read again from Shopify with corrected math, newest first ({reread.pct}% done).{" "}
          {reread.since ? <>Orders placed since <b>{reread.since}</b> are done. Sales, returns and profit for earlier dates (Summary, Products, Customers, Attribution, order pages) may still show the old figures.</> : <>Until it finishes, sales, returns and profit may still show the old figures.</>}
        </div>}
        <div className="sticky top-0 z-30">
          <FilterBar preset={f.preset} range={f.range} compare={f.compare} compareRange={f.compareRange} today={f.today} model={f.model} window={f.window}
            channels={f.allChannels} sets={sets} showAttribution={ATTR_PAGES.has(path)} ownDates={OWN_DATES[path] ?? null}
            lead={<div className="hdr-search"><GlobalSearch pages={NAV} compact /></div>} trail={<><span className="hidden sm:inline-flex">{synced}</span><UserMenu me={me} /></>} userId={me?.id ?? null} canEdit={me?.role !== "viewer"} />
        </div>
        <RememberDates userId={me?.id ?? null} headerQs={headerQs(f)} menuPages={MENU_PAGES} />
        <TeamBrowser signedIn={!!me} />
        <BackTrail labels={PAGE_LABELS} />
        {AUTO_REFRESH.has(path) && <AutoRefresh seconds={60} />}
        <main className="app-main space-y-4 px-4 py-4 sm:px-6"><PhoneSubs main={main} setup={setup} on={on} />{children}</main>
        <PhoneNav main={main} setup={setup} on={on} />
        <SelectionBar />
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
