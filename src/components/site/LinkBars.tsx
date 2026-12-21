"use client";
// A ranked bar list whose rows open a page (Pages: where visitors came from / went next).
import { useRouter } from "next/navigation";
import { useTransition, type ReactNode } from "react";
import { BarList, type BarItem } from "@/components/charts/Bars";
import { useBusy } from "@/components/shell/RouteBusy";

export function LinkBars({ items, cols, widths, ariaLabel, head }: {
  items: (BarItem & { cells: ReactNode[]; href: string | null })[]; cols: string[]; widths?: string[]; ariaLabel: string; head?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useBusy(pending);
  const go = (key: string) => { const href = items.find((i) => i.key === key)?.href; if (href) start(() => router.push(href)); };
  return <div className={pending ? "opacity-70" : ""}><BarList items={items} cols={cols} widths={widths} ariaLabel={ariaLabel} head={head} onPick={go} /></div>;
}
