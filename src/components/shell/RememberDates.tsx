"use client";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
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
    if (!dates) { setTabDates(""); return; } // a page with no dates in its address: the back button to dated one counts as a change
    if (dates === tabDates()) return;
    setTabDates(dates);
    if (document.visibilityState !== "visible") return;
    rememberDatesInBrowser(userId, dates);
  }, [sp, userId]);
  return null;
}
