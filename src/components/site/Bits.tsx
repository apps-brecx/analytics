import Link from "next/link";
import { qs, type Filters } from "@/lib/filters";
import type { Device } from "@/lib/site/common";
import type { TermKey } from "@/lib/glossary";
import { InfoTip } from "@/components/ui/InfoTip";
import { VsLine, type Vs } from "@/components/Card";

export const SITE_TABS: [string, string][] = [
  ["/site", "Overview"], ["/site/visitors", "Visitors"], ["/site/sessions", "Recordings"], ["/site/pages", "Pages"], ["/funnel", "Funnel"], ["/site/friction", "Problems"],
];

/** Sub-navigation for the website health section, with the device switch every page shares. `tab` = the one lit up, when it isn't the page itself. */
export function SiteTabs({ f, active, tab = active, device, keep = {}, showDevice = true }: { f: Filters; active: string; tab?: string; device: Device; keep?: Record<string, string | null>; showDevice?: boolean }) {
  const dev = device === "all" ? null : device;
  return (
    <div className="sec-tabrow flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-[var(--border)]">
      <div className="tabs sec-tabs border-b-0">
        {SITE_TABS.map(([href, label]) => <Link key={href} href={`${href}${qs(f, href === "/funnel" ? {} : { dev })}`} className={`tab ${href === tab ? "on" : ""}`}>{label}</Link>)}
      </div>
      {showDevice && (
        <div className="seg mb-1.5" role="group" aria-label="Device">
          {(["all", "mobile", "desktop"] as Device[]).map((d) => (
            <Link prefetch={false} key={d} href={`${active}${qs(f, { ...keep, dev: d === "all" ? null : d })}`} className={d === device ? "on" : ""} aria-current={d === device ? "true" : undefined}>{d === "all" ? "All devices" : d === "mobile" ? "Phone and tablet" : "Desktop"}</Link>
          ))}
        </div>
      )}
    </div>
  );
}

export type Status = "good" | "warn" | "bad" | null;
const STATUS = { good: { c: "var(--st-good)", i: "●", l: "Healthy" }, warn: { c: "var(--st-warn)", i: "▲", l: "Watch" }, bad: { c: "var(--st-critical)", i: "■", l: "Problem" } };

/**
 * A headline number with a status badge (icon + word, never colour alone) and a day-by-day sparkline.
 * `info` adds an info icon (a glossary key, or `infoText` for a one-off). With `href` the whole tile is a link;
 * the link sits underneath so the info icon stays its own button.
 */
export function Tile({ label, value, sub, status, series, href, statusLabel, info, infoText, infoExtra, vs }: { label: string; value: string; sub?: string; status?: Status; series?: number[]; href?: string; statusLabel?: string; info?: TermKey; infoText?: React.ReactNode; infoExtra?: React.ReactNode; vs?: Vs }) {
  const st = status ? STATUS[status] : null;
  return (
    <div className={`card relative flex h-full flex-col gap-0.5 px-3.5 py-2.5 ${href ? "tile-link" : ""} ${info || infoText ? "has-corner" : ""}`}>
      {href && <Link href={href} className="absolute inset-0" aria-label={`${label}: ${value}`} />}
      {(info || infoText) && <InfoTip corner term={info} text={infoText} label={info ? undefined : label} extra={infoExtra} />}
      <div className="corner-gap flex items-center justify-between gap-2">
        <span className="muted truncate text-xs">{label}</span>
        {st && <span className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: st.c }}><span style={{ fontSize: 8 }} aria-hidden>{st.i}</span>{statusLabel ?? st.l}</span>}
      </div>
      <div className="text-[22px] font-semibold leading-tight tracking-[-0.01em] tabular-nums">{value}</div>
      <VsLine c={vs} />
      <div className="mt-auto flex items-end justify-between gap-2">
        <span className="muted text-xs">{sub}</span>
        {series && series.length > 1 && <Spark values={series} />}
      </div>
    </div>
  );
}

export function Spark({ values, w = 84, h = 26, color = "var(--series-1)" }: { values: number[]; w?: number; h?: number; color?: string }) {
  const max = Math.max(...values, 1e-9), min = Math.min(...values, 0);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - ((v - min) / span) * (h - 4)}`).join(" ");
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="shrink-0"><polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

export function MiniBar({ v, color = "var(--series-1)", w = 64, title }: { v: number; color?: string; w?: number; title?: string }) {
  return <span className="inline-block h-1.5 bg-[var(--grid)] align-middle" style={{ width: w }} title={title}><span className="block h-1.5" style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, background: color }} /></span>;
}

export function DeviceIcon({ device }: { device: string | null }) {
  const phone = device === "mobile" || device === "tablet";
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-label={device ?? "device"} className="inline-block shrink-0 text-[var(--text-secondary)]">
      {phone ? <><rect x="4.5" y="1.5" width="7" height="13" rx="1.5" /><path d="M7 12.5h2" /></> : <><rect x="1.5" y="2.5" width="13" height="9" rx="1.2" /><path d="M5.5 14h5M8 11.5V14" /></>}
    </svg>
  );
}

export function Chip({ color, children, title }: { color?: string; children: React.ReactNode; title?: string }) {
  return <span className="chip" title={title}>{color && <span className="dot" style={{ background: color }} />}{children}</span>;
}

/** What this page can and cannot show yet, in one calm line. */
/** A small grey note. With `fold`, only that one line shows until it is opened (long explanations of how a number is worked out). */
export function Note({ children, fold }: { children: React.ReactNode; fold?: string }) {
  const cls = "rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface-1)] px-3 py-2 text-xs text-[var(--text-secondary)]";
  if (fold) return <details className={`note-fold ${cls}`}><summary>{fold}</summary><div className="mt-1.5">{children}</div></details>;
  return <div className={cls}>{children}</div>;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="card p-8 text-center"><div className="text-sm font-medium">{title}</div>{children && <div className="muted mx-auto mt-1 max-w-xl text-sm">{children}</div>}</div>;
}

export function Pager({ base, f, keep, page, total, per }: { base: string; f: Filters; keep: Record<string, string | null>; page: number; total: number; per: number }) {
  const pages = Math.ceil(total / per);
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between pt-2 text-sm">
      <span className="muted">{(page * per + 1).toLocaleString()} to {Math.min(total, (page + 1) * per).toLocaleString()} of {total.toLocaleString()}</span>
      <span className="flex gap-2">
        {page > 0 && <Link prefetch={false} className="btn" href={`${base}${qs(f, { ...keep, p: page > 1 ? String(page) : null })}`}>Newer</Link>}
        {page + 1 < pages && <Link prefetch={false} className="btn" href={`${base}${qs(f, { ...keep, p: String(page + 2) })}`}>Older</Link>}
      </span>
    </div>
  );
}

/** Two-letter country code in a small box (in place of flag emoji). */
export function CountryTag({ c }: { c: string | null | undefined }) {
  const code = c && /^[A-Za-z]{2}$/.test(c) ? c.toUpperCase() : "··";
  return <span title={c ?? "Unknown country"} className="inline-block min-w-[22px] rounded-[3px] border border-[var(--border)] px-1 text-center text-[10.5px] font-semibold leading-[15px] text-[var(--text-secondary)]">{code}</span>;
}
