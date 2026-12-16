"use client";
import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { datesFromAddress, rememberDatesInBrowser } from "@/lib/remembered-dates";

/**
 * Whatever dates a page is showing from its address become the remembered dates, however they got there:
 * the date picker, a "Today's summary" link, clicking a day on a chart, the back button, or a shared link.
 * So a reload, or the next page opened from the menu (whose links carry no dates), opens on the same dates.
 */
export function RememberDates({ userId }: { userId: string | null }) {
  const sp = useSearchParams();
  useEffect(() => {
    rememberDatesInBrowser(userId, datesFromAddress(new URLSearchParams(sp.toString())));
  }, [sp, userId]);
  return null;
}
