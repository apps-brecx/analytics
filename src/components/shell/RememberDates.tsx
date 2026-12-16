"use client";
import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { datesFromAddress, rememberDatesInBrowser } from "@/lib/remembered-dates";

/**
 * Whatever dates a page is showing from its address become the remembered dates, however they got there:
 * the date picker, a "Today's summary" link, clicking a day on a chart, the back button, or a shared link.
 * So a reload, or the next page opened from the menu (whose links carry no dates), opens on the same dates.
 *
 * Only when this tab's dates actually change, and only in the tab being looked at: a tab left open in the
 * background re-reads its page every minute, and must not put its older dates back over what was just picked
 * in another tab.
 */
export function RememberDates({ userId }: { userId: string | null }) {
  const sp = useSearchParams();
  const last = useRef<string | null>(null);
  useEffect(() => {
    const dates = datesFromAddress(new URLSearchParams(sp.toString()));
    if (!dates || dates === last.current) return;
    last.current = dates;
    if (document.visibilityState !== "visible") return;
    rememberDatesInBrowser(userId, dates);
  }, [sp, userId]);
  return null;
}
