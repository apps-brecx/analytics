import Link from "next/link";
import { qs, type Filters } from "@/lib/filters";

export const CUSTOMER_TABS: [string, string][] = [["/customers", "Overview"], ["/customers/ltv", "Lifetime value"], ["/customers/reorder", "Due to reorder"], ["/customers/after", "After they buy"]];

/** Sub-navigation for the customers section (hidden while the side menu shows the same pages). */
export function CustomerTabs({ f, active }: { f: Filters; active: string }) {
  return (
    <nav className="tabs sec-tabs" aria-label="Customer pages">
        {CUSTOMER_TABS.map(([href, label]) => <Link key={href} href={`${href}${qs(f, {})}`} className={`tab ${href === active ? "on" : ""}`}>{label}</Link>)}
    </nav>
  );
}

/** A small set of links that behave like a switch. */
export function Seg({ label, options, on, href }: { label: string; options: [string, string][]; on: string; href: (v: string) => string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => <Link prefetch={false} key={v} href={href(v)} className={v === on ? "on" : ""} aria-current={v === on ? "true" : undefined}>{l}</Link>)}
    </div>
  );
}
