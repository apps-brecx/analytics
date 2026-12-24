"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { withHeader } from "@/lib/address-mask";
import { notePage } from "@/lib/nav-memory";
import { datesFromAddress, rememberDatesInBrowser, setTabDates, tabDates } from "@/lib/remembered-dates";

/**
 * Whatever dates a page is showing from its address become the remembered dates, however they got there:
 * the date picker, a "Today's summary" link, clicking a day on a chart, the back button, or a shared link.
 * So a reload, or the next page opened from the menu (whose links carry no dates), opens on the same dates.
 *
 * Only when THIS TAB's dates change (compared with what the tab last showed, kept per tab in sessionStorage,
 * because this component is mounted afresh when the page re-reads itself every minute), and only in the tab
 * being looked at. Otherwise an older tab left open on "Today" put Today back over dates just picked in
 * another tab each time it refreshed.
 *
 * A page opened without them (a typed address, a bookmark, a reload: the address bar shows no dates, see
 * lib/address-mask.ts) then gets the dates it was drawn with into its own full address, so this tab stays on them
 * whatever is picked in another tab. That is not a pick, so nothing is saved for it.
 */
export function RememberDates({ userId, headerQs, menuPages }: { userId: string | null; /** The header filters this page shows, for the menu links. */ headerQs: string; menuPages: string[] }) {
  const sp = useSearchParams();
  const path = usePathname() ?? "/";
  // Menu links carry this page's header filters and remember this page's own filters (lib/nav-memory.ts).
  useEffect(() => {
    notePage({ userId, headerQs, path, sp: new URLSearchParams(sp.toString()), menuPages });
  }, [sp, path, userId, headerQs, menuPages]);
  useEffect(() => {
    const dates = datesFromAddress(new URLSearchParams(sp.toString()));
    if (dates && dates !== tabDates()) {
      setTabDates(dates);
      if (document.visibilityState === "visible") rememberDatesInBrowser(userId, dates);
    }
    const whole = withHeader(new URLSearchParams(sp.toString()), headerQs);
    if (!whole) return;
    setTabDates(datesFromAddress(whole));
    // Without Next.js's own keys in the state, Next.js takes over the new address (it puts its keys back itself).
    const state = Object.fromEntries(Object.entries(window.history.state ?? {}).filter(([k]) => !/^__(NA|PRIVATE_NEXTJS)/.test(k)));
    window.history.replaceState(state, "", `${path}?${whole}${window.location.hash}`);
  }, [sp, path, userId, headerQs]);
  return null;
}
