"use client";
import { usePathname } from "next/navigation";
import { SideMenu } from "./SideMenu";
import { menuPageOf, type Menu } from "@/lib/side-menu";

/** The side menu as drawn while a page is loading: same menu, with the page being opened already lit up. */
export function LoadingMenu({ menu, pages, tabs, open, initial }: { menu: Menu; pages: string[]; /** Tab addresses and the menu page each belongs to. */ tabs: Record<string, string>; open: string[]; initial: { mini: boolean; width: number } }) {
  const h = menuPageOf(usePathname() ?? "/", pages);
  return <SideMenu menu={menu} on={tabs[h] ?? h} initial={initial} open={open} />;
}
