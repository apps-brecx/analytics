"use client";
import { useEffect, useState } from "react";
import { OPEN_COOKIE, inSection, type Section } from "@/lib/side-menu";

// Which groups are open, as last left in this tab (each page draws its own menu, so it has to survive the page change).
// Only set in the browser.
let kept: string[] | null = null;
const keep = (list: string[]) => { kept = list; document.cookie = `${OPEN_COOKIE}=${encodeURIComponent(list.join("|"))}; path=/; max-age=31536000; samesite=lax`; };

/** The open groups: the ones left open, plus the group of the page you're on. */
export function useOpenGroups(sections: Section[], on: string, initial: string[]) {
  const here = sections.find((s) => s.subs && inSection(s, on))?.href;
  const withHere = (l: string[]) => (here && !l.includes(here) ? [...l, here] : l);
  const [open, setOpen] = useState(() => withHere(kept ?? initial));
  useEffect(() => { const next = withHere(kept ?? initial); keep(next); setOpen(next); }, [here]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (href: string) => { const next = open.includes(href) ? open.filter((x) => x !== href) : [...open, href]; keep(next); setOpen(next); };
  return { open, toggle };
}
