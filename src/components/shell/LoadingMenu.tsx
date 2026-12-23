"use client";
import { usePathname } from "next/navigation";
import { SideMenu } from "./SideMenu";
import { PhoneNav, PhoneSubs, PhoneTitle } from "./PhoneNav";
import { menuPageOf, type Menu } from "@/lib/side-menu";

/** The side menu as drawn while a page is loading: same menu, with the page being opened already lit up. */
export function LoadingMenu({ menu, pages, tabs, open, initial }: { menu: Menu; pages: string[]; /** Tab addresses and the menu page each belongs to. */ tabs: Record<string, string>; open: string[]; initial: { mini: boolean; width: number } }) {
  const h = menuPageOf(usePathname() ?? "/", pages);
  return <SideMenu menu={menu} on={tabs[h] ?? h} initial={initial} open={open} />;
}

type Part = { pages: string[]; tabs: Record<string, string> };
function useOn({ pages, tabs }: Part) { const h = menuPageOf(usePathname() ?? "/", pages); return tabs[h] ?? h; }

/** The phone's bottom bar, page name and tabs while a page is loading, so they stay put instead of vanishing on every tap. */
export function LoadingBar({ menu, ...p }: { menu: Menu } & Part) { return <PhoneNav menu={menu} on={useOn(p)} />; }
export function LoadingTitle(p: Part) { return <PhoneTitle on={useOn(p)} />; }
export function LoadingSubs({ menu, ...p }: { menu: Menu } & Part) { return <PhoneSubs menu={menu} on={useOn(p)} />; }
