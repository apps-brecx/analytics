import { cookies } from "next/headers";
import { NAV, NAV_MAIN, NAV_SETUP } from "../Shell";
import { LoadingMenu } from "./LoadingMenu";
import { SB_COOKIE, readSideMenu } from "./sideMenuState";
import { MENU_COOKIE, myMenu, parseMenuCookie, visible } from "@/lib/side-menu";

/**
 * Shown the moment a menu item or link is clicked, while the page's numbers are read: the same menu and frame,
 * with grey placeholders where the numbers will go. Each page folder's loading.tsx uses this.
 */
export function PageLoading() {
  const initial = readSideMenu(cookies().get(SB_COOKIE)?.value);
  const mine = myMenu(NAV_MAIN, NAV_SETUP, parseMenuCookie(cookies().get(MENU_COOKIE)?.value));
  const box = "rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-1)] animate-pulse";
  return (
    <div className="flex min-h-screen">
      <LoadingMenu main={visible(mine.main)} setup={visible(mine.setup)} hrefs={NAV.map(([h]) => h)} initial={initial} />
      <div className="min-w-0 flex-1" aria-busy="true" aria-live="polite">
        <div className="sticky top-0 z-30 h-[49px] border-b border-[var(--border)] bg-[var(--surface-1)]" />
        <main className="space-y-4 px-4 py-4 sm:px-6">
          <span className="sr-only">Loading</span>
          <div className="h-7 w-48 rounded bg-[var(--surface-2)] animate-pulse" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => <div key={i} className={`${box} h-[92px]`} />)}
          </div>
          <div className={`${box} h-64`} />
          <div className={`${box} h-48`} />
        </main>
      </div>
    </div>
  );
}
