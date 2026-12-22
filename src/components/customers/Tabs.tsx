import Link from "next/link";
import { qs, type Filters } from "@/lib/filters";

export const CUSTOMER_TABS: [string, string][] = [["/customers", "Overview"], ["/customers/ltv", "Lifetime value"], ["/customers/reorder", "Due to reorder"], ["/customers/after", "After they buy"]];

/** Sub-navigation for the customers section, with optional switches on the right. */
export function CustomerTabs({ f, active, right }: { f: Filters; active: string; right?: React.ReactNode }) {
  return (
    <div className="sec-tabrow flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-[var(--border)]">
      <div className="tabs sec-tabs border-b-0">
        {CUSTOMER_TABS.map(([href, label]) => <Link key={href} href={`${href}${qs(f, {})}`} className={`tab ${href === active ? "on" : ""}`}>{label}</Link>)}
      </div>
      {right && <div className="mb-1.5 flex flex-wrap items-center gap-2">{right}</div>}
    </div>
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
