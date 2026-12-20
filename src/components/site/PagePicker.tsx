"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Select, type Option } from "@/components/ui/Select";
import { useBusy } from "@/components/shell/RouteBusy";

/** Chooses which page's heat map to show. Each option's value is the link to that page's map. */
export function PagePicker({ page, options, current }: { page: string; options: Option[]; current: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useBusy(pending);
  // A page opened from another screen may not be in the top-pages list; keep it selectable so the button shows it.
  const all = options.some((o) => o.value === current) ? options : [{ value: current, label: page }, ...options];
  return <Select ariaLabel="Page" prefix="Page" wide search={all.length > 8} className={`max-w-[26rem] font-medium ${pending ? "opacity-60" : ""}`} options={all} value={current} onChange={(href) => start(() => router.push(href))} />;
}
