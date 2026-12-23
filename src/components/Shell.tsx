import { prisma } from "@/lib/db";
import { getFilters, qs } from "@/lib/filters";
import { FilterBar } from "./FilterBar";
import { AutoRefresh } from "./AutoRefresh";
import { cookies } from "next/headers";
import { SideMenu } from "./shell/SideMenu";
import { InstallBanner } from "./shell/InstallApp";
import { PhoneNav, PhoneSubs, PhoneTitle } from "./shell/PhoneNav";
import { SB_COOKIE, readSideMenu } from "./shell/sideMenuState";
import { SyncStatus } from "./shell/SyncStatus";
import { UserMenu } from "./shell/UserMenu";
import { RememberDates } from "./shell/RememberDates";
import { TeamBrowser } from "./shell/TeamBrowser";
import { BackTrail } from "./back/BackTrail";
import { currentUser, signinRequired } from "@/lib/users";
import { viewerId } from "@/lib/viewer";
import { GROUPS, OPEN_COOKIE, menuPageOf, myMenu, readOpen, sideMenuKey, visible, type Menu, type Section } from "@/lib/side-menu";
import { readStars, starsKey } from "@/lib/stars";
import { StarsProvider } from "./shell/Stars";
import { newAlerts } from "@/lib/worth";
import { pinnedReports } from "@/lib/reports/store";
import { redirect } from "next/navigation";
import { GlobalSearch } from "./search/GlobalSearch";
import { SelectionBar } from "./lists/SelectionBar";
import { freshness } from "@/lib/live/freshness";
import { ORDER_MAP_VERSION } from "@/lib/integrations/shopify";

/** One line of the side menu (see lib/side-menu.ts). */
export type NavSection = Section;
/**
 * The side menu. On top, always there: Home, Live now, Reports and Website. Then the main menu, whose names open and
 * close the pages under them, and Settings at the bottom. Every page keeps its own address.
 */
export const NAV_MENU: Menu = {
  main: [
    { href: "/", label: "Home", icon: "home", also: ["/insights"] },
    { href: "/live", label: "Live now", icon: "live" },
    { href: "/site", label: "Website", icon: "website", subs: [["/site", "Overview"], ["/site/visitors", "Visitors"], ["/site/sessions", "Recordings"], ["/site/pages", "Pages"], ["/funnel", "Funnel"], ["/site/friction", "Problems"]] },
    { href: "/orders", label: "Sales", icon: "sales", folder: true, subs: [["/orders", "Orders"], ["/products", "Products"], ["/profit", "Profit"], ["/discounts", "Discounts"]] },
    { href: "/marketing", label: "Marketing", icon: "channels", folder: true, subs: [["/marketing", "Channels & attribution"], ["/creative", "Ads"], ["/email", "Email & SMS"], ["/journeys", "Customer paths"]] },
    { href: "/customers", label: "Customers", icon: "customers", folder: true, subs: [["/customers", "Overview"], ["/customers/ltv", "Lifetime value"], ["/customers/reorder", "Due to reorder"], ["/customers/after", "After they buy"]] },
    { href: "/reports", label: "Reports", icon: "reports", subs: [["/reports", "All reports"], ["/reports/cards", "My cards"], ["/lists", "Lists"]] },
  ],
  setup: [
    { href: "/settings", label: "Settings", icon: "settings", folder: true, subs: [["/settings", "People & targets"], ["/costs", "Costs"], ["/connections", "Connections"], ["/ad-signals", "Ad signals"], ["/health", "Data quality"]] },
  ],
};
/** Pages that are a tab of a menu page, or open from one: which menu page lights up for them, and their own name. */
const TAB_PAGES: Record<string, [menuPage: string, name: string]> = {
  "/insights": ["/insights", "Alerts"],
  "/attribution": ["/marketing", "Compare models"],
  "/site/heatmaps": ["/site/pages", "Heat maps"],
  "/tracking": ["/health", "Tracking"],
  "/added": ["/health", "What tracking added"],
};
const ALL_SECTIONS = GROUPS.flatMap((g) => NAV_MENU[g]);
const SUBS = ALL_SECTIONS.flatMap((s) => (s.subs ?? [[s.href, s.label] as [string, string]]).map(([h, l]) => ({ sec: s, href: h, label: l })));
/** Every address in the menu, plus the tabs: a page's own filters are remembered for its next visit. */
export const MENU_PAGES = [...SUBS.map((x) => x.href), ...Object.keys(TAB_PAGES)];
/** The header filters every menu link carries: dates and comparison always, model and lookback as picked. */
const headerQs = (f: Awaited<ReturnType<typeof getFilters>>) => qs(f, { model: f.model, window: String(f.window) });
/** Every page, flat, for the search box: "Marketing: Ads" and so on, tabs included. */
export const NAV: [string, string][] = [
  ...SUBS.map((x) => [x.href, !x.sec.subs || x.label === "Overview" ? x.sec.label : `${x.sec.label}: ${x.label}`] as [string, string]),
  ["/insights", "Alerts"], ["/attribution", "Marketing: Compare attribution models"], ["/site/heatmaps", "Website: Heat maps"], ["/tracking", "Settings: Tracking"], ["/added", "Settings: What tracking added"],
];
/** What a page is called on its own, outside its group: back buttons and starred pages ("Website", "Recordings"). */
export const PAGE_LABELS: Record<string, string> = Object.fromEntries([
  ...SUBS.map((x) => [x.href, x.label === "Overview" ? x.sec.label : x.label]),
  ...Object.entries(TAB_PAGES).map(([h, [, name]]) => [h, name]),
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
const ATTR_PAGES = new Set(["/", "/attribution", "/marketing", "/journeys", "/creative", "/email"]);
// Pages that re-read their numbers every minute while open (Live has its own faster refresh; pages with forms are left alone).
const AUTO_REFRESH = new Set(["/", "/attribution", "/marketing", "/journeys", "/funnel", "/products", "/profit", "/discounts", "/customers", "/creative", "/email", "/health"]);

type SP = Record<string, string | string[] | undefined>;

/** Which menu page lights up for an address (a tab lights up the page it is in). */
export function activeHref(path: string) {
  const h = menuPageOf(path, MENU_PAGES);
  return TAB_PAGES[h]?.[0] ?? h;
}

export async function Shell({ path, sp, children }: { path: string; sp: SP; children: React.ReactNode }) {
  const [me, required] = await Promise.all([currentUser(), signinRequired()]);
  if (required && !me) redirect(`/signin?next=${encodeURIComponent(path)}`);
  const f = await getFilters(sp);
  const viewer = await viewerId();
  const [sets, demo, last, reread, savedMenu, savedStars, pins, alerts] = await Promise.all([
    prisma.channelSet.findMany({ orderBy: { name: "asc" } }),
    prisma.setting.findUnique({ where: { key: "demo_data" } }),
    freshness(),
    rereadState(),
    viewer ? prisma.setting.findUnique({ where: { key: sideMenuKey(viewer) } }) : Promise.resolve(null),
    viewer ? prisma.setting.findUnique({ where: { key: starsKey(viewer) } }) : Promise.resolve(null),
    pinnedReports(viewer),
    path === "/" ? 0 : newAlerts(viewer),
  ]);
  // This person's own menu (order, hidden pages, names), else the standard one. Search and back buttons keep the standard names.
  const mine = myMenu(NAV_MENU, savedMenu?.value);
  // Reports this person pinned show under Reports in their menu.
  for (const sec of mine.main) if (sec.href === "/reports") sec.subs.push(...pins.map((r) => ({ href: `/reports/${r.id}`, label: r.name.slice(0, 40), hidden: false, std: r.name.slice(0, 40) })));
  const menu = visible(mine);
  const newest = last.reduce<Date | null>((m, x) => (x.at && (!m || x.at > m) ? x.at : m), null);
  const synced = <SyncStatus items={last.map((x) => ({ key: x.key, label: x.label, state: x.state, age: x.at ? ago(x.at) : "nothing yet", note: x.note }))} newest={newest ? ago(newest) : "–"} />;
  const on = activeHref(path);
  return (
    <StarsProvider stars={readStars(savedStars?.value)} names={PAGE_LABELS}>
    <div className="flex min-h-screen">
      <SideMenu menu={menu} on={on} initial={readSideMenu(cookies().get(SB_COOKIE)?.value)} open={readOpen(cookies().get(OPEN_COOKIE)?.value)} alerts={alerts} mine={mine} />
      <div className="min-w-0 flex-1">
        {demo?.value === true && <div className="border-b border-[color-mix(in_srgb,var(--st-warn)_45%,var(--border))] bg-[color-mix(in_srgb,var(--st-warn)_10%,var(--surface-1))] px-6 py-1.5 text-xs">Sample data: these numbers are made up so the pages can be checked. They are replaced when the real Shopify sync runs.</div>}
        {reread && <div className="border-b border-[color-mix(in_srgb,var(--st-warn)_45%,var(--border))] bg-[color-mix(in_srgb,var(--st-warn)_10%,var(--surface-1))] px-6 py-1.5 text-xs" role="status">
          <b>Sales figures are still updating.</b> Every order is being read again from Shopify with corrected math, newest first ({reread.pct}% done).{" "}
          {reread.since ? <>Orders placed since <b>{reread.since}</b> are done. Sales, returns and profit for earlier dates (Summary, Products, Customers, Attribution, order pages) may still show the old figures.</> : <>Until it finishes, sales, returns and profit may still show the old figures.</>}
        </div>}
        <div className="sticky top-0 z-30">
          <FilterBar preset={f.preset} range={f.range} compare={f.compare} compareRange={f.compareRange} today={f.today} model={f.model} window={f.window}
            channels={f.allChannels} sets={sets} showAttribution={ATTR_PAGES.has(path)} ownDates={OWN_DATES[path] ?? null}
            lead={<><PhoneTitle on={on} /><div className="hdr-search"><GlobalSearch pages={NAV} compact /></div></>} trail={<><span className="hidden sm:inline-flex">{synced}</span><span className="hidden md:inline-flex"><UserMenu me={me} /></span></>} userId={me?.id ?? null} canEdit={me?.role !== "viewer"} />
        </div>
        <PhoneSubs menu={menu} on={on} />
        <RememberDates userId={me?.id ?? null} headerQs={headerQs(f)} menuPages={MENU_PAGES} />
        <TeamBrowser signedIn={!!me} />
        <BackTrail labels={PAGE_LABELS} />
        {AUTO_REFRESH.has(path) && <AutoRefresh seconds={60} />}
        <main className="app-main px-4 py-4 sm:px-6">{path === "/" && <InstallBanner />}{children}</main>
        <PhoneNav menu={menu} on={on} alerts={alerts} me={me && { name: me.name, email: me.email }} />
        <SelectionBar />
      </div>
    </div>
    </StarsProvider>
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
