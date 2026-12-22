import Link from "next/link";
import { qs, type Filters } from "@/lib/filters";
import type { Device } from "@/lib/site/common";

/** The three views of Website > Pages. Details and Heat map stay on the page you picked. */
export function PageViews({ f, active, device, details, heat }: { f: Filters; active: "all" | "details" | "heat"; device: Device; /** The page to open: its type, and its address when it's one page. */ details: { type: string; path: string | null } | null; heat: string | null }) {
  const dev = device === "all" ? null : device;
  const tabs: [string, string, string | null][] = [
    ["all", "All pages", `/site/pages${qs(f, { dev })}`],
    ["details", "One page: details", details && `/site/pages/${details.type}${qs(f, { dev, path: details.path })}`],
    // The heat map is of one screen size: phones only when phones were picked.
    ["heat", "One page: heat map", heat && `/site/heatmaps${qs(f, { page: heat, dev: device === "mobile" ? "mobile" : null })}`],
  ];
  return (
    <nav className="tabs" aria-label="Pages views">
      {tabs.map(([k, label, href]) => href && <Link key={k} href={href} className={`tab ${k === active ? "on" : ""}`} aria-current={k === active ? "page" : undefined}>{label}</Link>)}
    </nav>
  );
}
