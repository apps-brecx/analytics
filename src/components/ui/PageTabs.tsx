import Link from "next/link";
import { qs, type Filters } from "@/lib/filters";

/** Pages that are parts of one page: each tab keeps its own address, so links and starred tabs open the right one. */
export function PageTabs({ f, active, tabs, label }: { f: Filters; active: string; tabs: [href: string, label: string][]; label: string }) {
  return (
    <nav className="tabs" aria-label={label}>
      {tabs.map(([href, l]) => <Link key={href} href={`${href}${qs(f, {})}`} className={`tab ${href === active ? "on" : ""}`} aria-current={href === active ? "page" : undefined}>{l}</Link>)}
    </nav>
  );
}

export const CHANNEL_TABS: [string, string][] = [["/marketing", "Channels"], ["/attribution", "Compare models"]];
export const DATA_TABS: [string, string][] = [["/health", "Checks"], ["/tracking", "Tracking"], ["/added", "What tracking added"]];
