// Small pieces shared by the search results and the record pages (order, product, customer, ad).
import Link from "next/link";
import type { Hit, Kind } from "@/lib/search";

const PATHS: Record<Kind | "page", React.ReactNode> = {
  order: <><path d="M3.5 2.5h9v11l-1.5-1-1.5 1-1.5-1-1.5 1-1.5-1-1.5 1z" /><path d="M5.5 5.5h5M5.5 8h5" /></>,
  product: <><path d="M8 1.8 13.5 4.6v6.8L8 14.2 2.5 11.4V4.6z" /><path d="M2.5 4.6 8 7.4l5.5-2.8M8 7.4v6.8" /></>,
  customer: <><circle cx="8" cy="5.5" r="2.6" /><path d="M2.8 13.5c.6-2.6 2.6-3.9 5.2-3.9s4.6 1.3 5.2 3.9" /></>,
  ad: <><path d="M2.5 6.5v3h2l5 3v-9l-5 3z" /><path d="M11.8 6.2c.8.9.8 2.7 0 3.6" /></>,
  email: <><rect x="2" y="3.5" width="12" height="9" rx="1.2" /><path d="m2.5 4.5 5.5 4 5.5-4" /></>,
  code: <><path d="M2.5 8.2V3.5a1 1 0 0 1 1-1h4.7l5.3 5.3-5.7 5.7z" /><circle cx="5.6" cy="5.6" r=".9" /></>,
  visitor: <><rect x="1.8" y="2.8" width="12.4" height="8.4" rx="1.2" /><path d="M5.5 13.5h5M8 11.2v2.3" /></>,
  channel: <><path d="M2.5 6.5 3.6 3h8.8l1.1 3.5" /><path d="M3.2 6.8V13h9.6V6.8M2.5 6.5c0 1 .8 1.6 1.8 1.6S6.2 7.5 6.2 6.5c0 1 .8 1.6 1.8 1.6s1.8-.6 1.8-1.6c0 1 .8 1.6 1.8 1.6s1.9-.6 1.9-1.6" /></>,
  page: <><rect x="2.5" y="2.5" width="11" height="11" rx="1.4" /><path d="M2.5 6h11M6 6v7.5" /></>,
};

export function KindIcon({ kind, size = 16 }: { kind: Kind | "page"; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" aria-hidden className="shrink-0">{PATHS[kind]}</svg>;
}

/** A status word in a quiet outlined tag. Colour is a hint only; the word carries the meaning. */
export function Tag({ children, tone }: { children: React.ReactNode; tone?: "good" | "bad" | "warn" }) {
  const c = tone === "good" ? "var(--good-text)" : tone === "bad" ? "var(--bad-text)" : tone === "warn" ? "var(--st-serious)" : undefined;
  return <span className="rec-tag" style={c ? { color: c, borderColor: `color-mix(in srgb, ${c} 45%, var(--border))` } : undefined}>{children}</span>;
}

/** One search result as a row. */
export function HitRow({ hit }: { hit: Hit }) {
  return (
    <Link href={hit.href} className="srch-row">
      <span className="srch-ico"><KindIcon kind={hit.kind} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2"><span className="truncate font-medium">{hit.title}</span>{hit.flag && <Tag>{hit.flag}</Tag>}</span>
        <span className="muted block truncate text-xs">{hit.sub}</span>
      </span>
      {hit.meta && <span className="shrink-0 text-sm tabular-nums">{hit.meta}</span>}
    </Link>
  );
}

/** Label and value pairs, one per line, for the facts of a record. */
export function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="rec-facts">
      {rows.filter(([, v]) => v != null && v !== "" && v !== false).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

/** A plus/minus ledger: what came in, what went out, what is left. */
// A "minus" row takes money off, so a positive value shows as "−$5.00"; a negative one
// (a return that gives money back, say) adds, and shows as "+$4.95".
export function ledgerMoney(v: number, kind?: string) {
  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  if (Math.abs(v) < 0.005) return usd.format(0);
  if (kind === "minus") return `${v > 0 ? "−" : "+"}${usd.format(Math.abs(v))}`;
  return usd.format(v);
}
const money = ledgerMoney;

export function Ledger({ rows }: { rows: { label: string; value: number | null; hint?: React.ReactNode; kind?: "plus" | "minus" | "total" | "plain"; missing?: string }[] }) {
  return (
    <table className="rec-ledger">
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} className={r.kind === "total" ? "total" : undefined}>
            <td>{r.label}{r.hint && <span className="muted ml-2 text-xs">{r.hint}</span>}</td>
            <td className="num">{r.value == null ? <span className="text-[var(--bad-text)]">{r.missing ?? "missing"}</span> : money(r.value, r.kind)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Crumbs({ items }: { items: [string, string | null][] }) {
  return (
    <nav className="muted flex flex-wrap items-center gap-1.5 text-xs" aria-label="Breadcrumb">
      {items.map(([label, href], i) => (
        <span key={label + i} className="flex items-center gap-1.5">{i > 0 && <span aria-hidden>/</span>}{href ? <Link href={href} className="hover:underline">{label}</Link> : <span>{label}</span>}</span>
      ))}
    </nav>
  );
}

/** Shown in place of a shopper's record when this browser is not the owner's. */
export function Locked({ what }: { what: string }) {
  return (
    <div className="card mx-auto max-w-xl p-6 text-center">
      <div className="text-sm font-medium">{what} can only be opened from the owner&apos;s browser</div>
      <p className="muted mx-auto mt-1 max-w-md text-sm">The dashboard has no login, so records about single shoppers stay locked on other devices. Enter the owner code once on the Connections page and this device can open them too.</p>
      <Link href="/connections" className="btn mt-3 inline-block">Go to Connections</Link>
    </div>
  );
}

/** A horizontal share bar with its percentage, for attribution credit. */
export function ShareBar({ v }: { v: number }) {
  return (
    <span className="flex items-center gap-2">
      <span className="inline-block h-1.5 w-24 rounded bg-[var(--grid)]"><span className="block h-1.5 rounded bg-[var(--series-1)]" style={{ width: `${Math.max(2, Math.min(100, v * 100))}%` }} /></span>
      <span className="tabular-nums">{(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%</span>
    </span>
  );
}
