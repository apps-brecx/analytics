"use client";
import { usePathname } from "next/navigation";
import { SideMenu } from "./SideMenu";
import type { NavSection } from "../Shell";

/** The side menu as drawn while a page is loading: same menu, with the page being opened already lit up. */
export function LoadingMenu({ main, setup, hrefs, initial }: { main: NavSection[]; setup: NavSection[]; hrefs: string[]; initial: { mini: boolean; width: number } }) {
  const path = usePathname() ?? "/";
  const all = hrefs.filter((h) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`)));
  const on = all.sort((a, b) => b.length - a.length)[0] ?? path;
  return <SideMenu main={main} setup={setup} on={on} initial={initial} />;
}
