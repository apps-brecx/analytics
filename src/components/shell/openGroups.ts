"use client";
import { useEffect, useState } from "react";
import { OPEN_COOKIE, inSection, type Section } from "@/lib/side-menu";

// Which group is open, as last left in this tab (each page draws its own menu, so it has to survive the page change).
// Only set in the browser.
let kept: string[] | null = null;
const keep = (list: string[]) => { kept = list; document.cookie = `${OPEN_COOKIE}=${encodeURIComponent(list.join("|"))}; path=/; max-age=31536000; samesite=lax`; };

/** The open group, never more than one: opening one closes the other, and going to a page opens its group. `on` is "" for a page shown under Starred, which leaves the groups as they are. */
export function useOpenGroups(sections: Section[], on: string, initial: string[]) {
  const here = sections.find((s) => s.subs && inSection(s, on))?.href;
  const now = () => (here ? [here] : (kept ?? initial).slice(-1));
  const [open, setOpen] = useState(now);
  useEffect(() => { const next = now(); keep(next); setOpen(next); }, [here]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (href: string) => { const next = open.includes(href) ? [] : [href]; keep(next); setOpen(next); };
  return { open, toggle };
}
