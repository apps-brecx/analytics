import { cookies } from "next/headers";
import { MENU_PAGES, NAV_MENU, PAGE_LABELS, activeHref } from "../Shell";
import { StarsProvider } from "./Stars";
import { STARS_COOKIE, readStars } from "@/lib/stars";
import { LoadingBar, LoadingMenu, LoadingSubs, LoadingTitle } from "./LoadingMenu";
import { SB_COOKIE, readSideMenu } from "./sideMenuState";
import { MENU_COOKIE, OPEN_COOKIE, myMenu, parseMenuCookie, readOpen, visible } from "@/lib/side-menu";

/**
 * Shown the moment a menu item or link is clicked, while the page's numbers are read: the same menu and frame,
 * with grey placeholders where the numbers will go. Each page folder's loading.tsx uses this.
 */
export function PageLoading() {
  const initial = readSideMenu(cookies().get(SB_COOKIE)?.value);
  const mine = myMenu(NAV_MENU, parseMenuCookie(cookies().get(MENU_COOKIE)?.value));
  const menu = visible(mine), part = { pages: MENU_PAGES, tabs: Object.fromEntries(MENU_PAGES.map((h) => [h, activeHref(h)])) };
  const panel = "rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-1)]";
  return (
    <StarsProvider stars={readStars(parseMenuCookie(cookies().get(STARS_COOKIE)?.value))} names={PAGE_LABELS}>
    <div className="flex min-h-screen">
      <LoadingMenu menu={menu} {...part} open={readOpen(cookies().get(OPEN_COOKIE)?.value)} initial={initial} />
      <div className="min-w-0 flex-1" aria-busy="true" aria-live="polite">
        <div className="route-bar" data-on="" aria-hidden><span /></div>
        {/* The header row: search and filter buttons, as grey shapes. */}
        <div className="sticky top-0 z-30 hdr-loading flex h-[49px] items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-1)] px-4 sm:px-6">
          <LoadingTitle {...part} />
          <span className="sk hidden h-[30px] w-44 md:block" /><span className="sk h-[30px] w-20 md:w-36" /><span className="sk hidden h-[30px] w-40 md:block" /><span className="sk hidden h-[30px] w-24 md:block" />
          <span className="ml-auto hidden items-center gap-2 text-xs text-[var(--text-secondary)] md:flex"><span className="sk-spin" aria-hidden />Loading…</span>
        </div>
        <LoadingSubs menu={menu} {...part} />
        <main className="space-y-4 px-4 py-4 sm:px-6">
          <span className="sr-only">Loading</span>
          <div className="flex items-center gap-3"><span className="sk hidden h-6 w-40 md:block" /><span className="sk h-3.5 w-64" /></div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className={`${panel} space-y-3 p-4`}><span className="sk block h-3 w-20" /><span className="sk block h-6 w-28" /><span className="sk block h-3 w-16" /></div>
            ))}
          </div>
          <div className={`${panel} p-4`}>
            <span className="sk block h-3.5 w-36" />
            <div className="mt-6 flex h-44 items-end gap-2">
              {[38, 55, 47, 70, 62, 80, 58, 74, 66, 88, 72, 60, 78, 92, 68, 84].map((h, i) => <span key={i} className="sk flex-1" style={{ height: `${h}%` }} />)}
            </div>
          </div>
          <div className={`${panel} divide-y divide-[var(--border)]`}>
            <div className="p-4"><span className="sk block h-3.5 w-44" /></div>
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center gap-6 px-4 py-3"><span className="sk h-3 w-40" /><span className="sk ml-auto h-3 w-16" /><span className="sk h-3 w-16" /><span className="sk hidden h-3 w-16 sm:block" /></div>
            ))}
          </div>
        </main>
        <LoadingBar menu={menu} {...part} />
      </div>
    </div>
    </StarsProvider>
  );
}
