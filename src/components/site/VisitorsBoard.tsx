"use client";
// The Visitors page body: Live now's tiles, breakdowns and click-to-filter, for any date range.
// The server does the counting (lib/site/visitors.ts); a click here changes the address, and the page re-reads
// with the new filter. While it does, the page dims instead of jumping, and the scroll position stays put.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { AddToList } from "@/components/lists/AddToList";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import { Select } from "@/components/ui/Select";
import { InfoTip } from "@/components/ui/InfoTip";
import { VsLine, vs } from "@/components/Card";
import { channelLabel } from "@/lib/channels";
import { channelHref } from "@/lib/marketing-links";
import type { TermKey } from "@/lib/glossary";
import type { Board, Person, Step, VisitorFilters, Who } from "@/lib/site/visitors";
import { visitorName } from "@/lib/site/names";
import { useBusy } from "@/components/shell/RouteBusy";

type Over = Partial<Record<"dev" | "src" | "pg" | "cc" | "who" | "st" | "p", string | null>>;
export type BoardProps = {
  board: Board; people: Person[]; total: number; pageNames: Record<string, string>;
  vf: VisitorFilters; page: number; per: number;
  /** Address parameters that are not this page's own filters (dates, model…), kept on every link. */
  base: Record<string, string>;
  /** The tiles' counts for the comparison dates, same filters (null when there is no comparison). */
  prev?: Pick<Board, "people" | "product" | "cart" | "checkout" | "bought"> | null;
};

const STEP: Record<Exclude<Step, "all" | "left" | "rage">, { label: string; color: string; term: TermKey; min: number }> = {
  product: { label: "Viewed a product", color: "var(--series-1)", term: "visitorsProduct", min: 3 },
  cart: { label: "Added to cart", color: "var(--st-warn)", term: "visitorsCart", min: 4 },
  checkout: { label: "Reached checkout", color: "var(--st-serious)", term: "visitorsCheckout", min: 6 },
  bought: { label: "Bought", color: "var(--st-good)", term: "visitorsBought", min: 10 },
};
const STEP_KEYS = Object.keys(STEP) as (keyof typeof STEP)[];
const stepColor = (st: number) => (st >= 10 ? STEP.bought.color : st >= 6 ? STEP.checkout.color : st >= 4 ? STEP.cart.color : st >= 3 ? STEP.product.color : "var(--text-secondary)");
const stepLabel = (st: number) => (st >= 10 ? "Bought" : st >= 6 ? "Reached checkout" : st >= 4 ? "Added to cart" : st >= 3 ? "Viewed a product" : "Just looked");
const WHO_LABEL: Record<Who, string> = { all: "Everyone", new: "First time here", returning: "Been here before", customers: "Past customers" };

const num = (v: number) => Math.round(v).toLocaleString("en-US");
const pct = (a: number, b: number) => { const v = b ? a / b : 0; return `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`; };
const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
function flag(c: string | null) {
  if (!c || !/^[A-Z]{2}$/.test(c) || c === "XX" || c === "T1") return "🌐";
  return String.fromCodePoint(...[...c].map((x) => 0x1f1e6 + x.charCodeAt(0) - 65));
}
const COUNTRY = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
const countryName = (c: string | null) => { if (!c || c === "??") return "Unknown"; try { return COUNTRY?.of(c) ?? c; } catch { return c; } };
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function dur(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
const nameOf = (p: Person) => p.name ?? visitorName(p.id);

function Device({ d }: { d: string | null }) {
  return d === "mobile" || d === "tablet"
    ? <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Phone"><rect x="4" y="1.5" width="8" height="13" rx="1.5" /><path d="M7 12.5h2" /></svg>
    : <svg width="13" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Computer"><rect x="1.5" y="2.5" width="13" height="9" rx="1" /><path d="M5.5 14h5" /></svg>;
}
const Dot = ({ color }: { color: string }) => <span className="lv-dot" style={{ background: color }} />;
function Chip({ color, children }: { color: string; children: React.ReactNode }) {
  return <span className="lv-chip" style={{ color, borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 8%, transparent)` }}>{children}</span>;
}

export function VisitorsBoard({ board: b, people, total, pageNames, vf, page, per, base, prev }: BoardProps) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useBusy(pending);
  const [sel, setSel] = useState<string | null>(null);
  const names = { ...b.pageNames, ...pageNames };
  const pageTitle = (p: string) => names[p] ?? p;

  const href = (over: Over) => {
    const q = new URLSearchParams(base);
    const cur: Over = { dev: vf.dev === "all" ? null : vf.dev, src: vf.src, pg: vf.pg, cc: vf.cc, who: vf.who === "all" ? null : vf.who, st: vf.st === "all" ? null : vf.st };
    for (const [k, v] of Object.entries({ ...cur, ...over })) if (v != null && v !== "all") q.set(k, v);
    if ("p" in over && over.p) q.set("p", over.p); else q.delete("p"); // a new filter starts on page 1
    const s = q.toString();
    return `/site/visitors${s ? `?${s}` : ""}`;
  };
  const go = (over: Over) => { setSel(null); start(() => router.push(href(over), { scroll: false })); };
  const toggle = (k: "src" | "pg" | "cc" | "st" | "who" | "dev", v: string) => go({ [k]: (vf[k] ?? "all") === v ? null : v });

  const filtered = vf.dev !== "all" || vf.src || vf.pg || vf.cc || vf.who !== "all" || vf.st !== "all";
  const pills: [string, Over][] = [
    ...(vf.st !== "all" ? [[vf.st === "left" ? "Carted, didn't buy" : vf.st === "rage" ? "Rage-clicked" : STEP[vf.st].label, { st: null }] as [string, Over]] : []),
    ...(vf.pg ? [[`Landed on ${pageTitle(vf.pg)}`, { pg: null }] as [string, Over]] : []),
    ...(vf.cc ? [[`In ${countryName(vf.cc)}`, { cc: null }] as [string, Over]] : []),
    ...(vf.dev !== "all" ? [[vf.dev === "mobile" ? "On a phone" : "On a computer", { dev: null }] as [string, Over]] : []),
  ];
  const selected = sel ? people.find((p) => p.id === sel) ?? null : null;
  const pages = Math.max(1, Math.ceil(total / per));
  const maxHour = Math.max(1, ...b.byHour);

  return (
    <div className={`lv space-y-3 transition-opacity ${pending ? "opacity-60" : ""}`} aria-busy={pending}>
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Select ariaLabel="Came from" prefix="Came from" value={vf.src ?? "all"} onChange={(v) => go({ src: v === "all" ? null : v })} wide
          options={[{ value: "all", label: "Anywhere" }, ...b.sources.map((r) => ({ value: r.key, label: channelLabel(r.key), hint: `${num(r.n)} people` })), ...(vf.src && !b.sources.some((r) => r.key === vf.src) ? [{ value: vf.src, label: channelLabel(vf.src) }] : [])]} />
        <Select ariaLabel="Visitors" prefix="Visitors" value={vf.who} onChange={(v) => go({ who: v === "all" ? null : v })}
          options={(Object.keys(WHO_LABEL) as Who[]).map((k) => ({ value: k, label: WHO_LABEL[k] }))} />
        {pills.map(([label, over]) => <button key={label} className="lv-filter" onClick={() => go(over)} title="Remove this filter">{label} <span aria-hidden>×</span></button>)}
        {filtered && <button className="lv-link text-xs" onClick={() => go({ dev: null, src: null, pg: null, cc: null, who: null, st: null })}>Clear filters</button>}
        {pending && <span className="muted text-xs">Updating…</span>}
      </div>

      {/* Headline numbers: each one filters the list */}
      <div className="kpis grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
        <div className={`lv-kpi has-corner${vf.st === "all" ? " on" : ""}`}>
          <button className="lv-hit" onClick={() => go({ st: null })} aria-label="Show everyone" />
          <div className="muted label-row text-xs"><span className="lbl">People</span></div>
          <div className="lv-big">{num(b.people)}</div>
          <VsLine c={vs(b.people, prev?.people, num)} />
          <div className="muted text-xs">{num(b.visits)} visits · {pct(b.fresh, b.people)} first time here</div>
          <InfoTip corner term="visitorsPeople" />
        </div>
        {STEP_KEYS.map((s) => (
          <div key={s} className={`lv-kpi has-corner${vf.st === s ? " on" : ""}`}>
            <button className="lv-hit" onClick={() => toggle("st", s)} aria-label={`Show only people who: ${STEP[s].label}`} />
            <div className="muted label-row text-xs"><Dot color={STEP[s].color} /><span className="lbl">{STEP[s].label}</span></div>
            <div className="lv-big">{num(b[s])}</div>
            <VsLine c={vs(b[s], prev?.[s], num)} />
            <div className="muted text-xs">{pct(b[s], b.people)} of people{s === "bought" && b.known ? ` · we know ${pct(b.known, b.people)} by email` : ""}</div>
            <InfoTip corner term={STEP[s].term} />
          </div>
        ))}
      </div>

      <Attention b={b} vf={vf} toggle={toggle} />

      {/* Breakdowns: each row filters the page */}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Breakdown title="Where they came from" term="visitorsSources" rows={b.sources.map((r) => ({ key: r.key, label: channelLabel(r.key), n: r.n, href: channelHref(r.key, "") ?? undefined }))} active={vf.src} onPick={(k) => toggle("src", k)} />
        <Breakdown title="Where they landed" term="visitorsLandings" rows={b.landings.map((r) => ({ key: r.key, label: pageTitle(r.key), sub: r.key, n: r.n }))} active={vf.pg} onPick={(k) => toggle("pg", k)} />
        <section className="card flush min-w-0">
          <div className="panel-head"><h2 className="section">Where they are</h2><InfoTip term="visitorsGeo" /></div>
          {b.phones + b.computers > 0 && <div className="px-3.5 pt-2.5">
            <div className="lv-split" role="group" aria-label="Device">
              <button className={vf.dev === "mobile" ? "on" : ""} style={{ flexGrow: Math.max(b.phones, 0.6) }} onClick={() => toggle("dev", "mobile")}><Device d="mobile" /> Phone {pct(b.phones, b.phones + b.computers)}</button>
              <button className={vf.dev === "desktop" ? "on" : ""} style={{ flexGrow: Math.max(b.computers, 0.6) }} onClick={() => toggle("dev", "desktop")}><Device d="desktop" /> Computer {pct(b.computers, b.phones + b.computers)}</button>
            </div>
          </div>}
          <Bars rows={b.countries.slice(0, 6).map((r) => ({ key: r.key, label: `${flag(r.key === "??" ? null : r.key)} ${countryName(r.key)}`, n: r.n }))} active={vf.cc} onPick={(k) => toggle("cc", k)} />
        </section>
        <section className="card flush flex min-w-0 flex-col">
          <div className="panel-head"><h2 className="section">When they visit</h2><InfoTip term="visitorsHours" /></div>
          <div className="panel-body mt-auto">
            <div className="flex h-36 items-end gap-[3px]">
              {b.byHour.map((v, h) => <div key={h} className="flex-1 rounded-t" style={{ height: `${Math.max(2, (v / maxHour) * 100)}%`, background: "var(--series-1)" }} title={`${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "am" : "pm"} · ${num(v)} visits`} />)}
            </div>
            <div className="muted mt-1 flex justify-between text-xs"><span>12am</span><span>6am</span><span>noon</span><span>6pm</span><span>11pm</span></div>
            <p className="muted mt-2 text-xs">Store time. Busiest: {busiest(b.byHour)}</p>
          </div>
        </section>
      </div>

      {/* The people */}
      <section className="card flush min-w-0">
        <div className="panel-head">
          <div className="flex items-center gap-3">
            <SelectAll kind="visitor" ids={people.map((p) => p.id)} label="Tick every visitor shown" />
            <h2 className="section">{vf.st === "all" && !filtered ? "Everyone" : "People who match"} <span className="lv-count">{num(total)}</span></h2>
          </div>
          <InfoTip term="visitorsList" />
        </div>
        <div className="vb-row lv-head" aria-hidden>
          <span /><span>Person</span><span>Came from</span><span>Visits</span><span>Furthest they got</span><span className="text-right">Last seen</span>
        </div>
        {people.map((p) => (
          <div key={p.id} role="button" tabIndex={0} className={`vb-row lv-person cursor-pointer${sel === p.id ? " on" : ""}`} onClick={() => setSel(p.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSel(p.id); } }}>
            <span onClick={(e) => e.stopPropagation()}><SelectBox kind="visitor" id={p.id} label={`Tick ${nameOf(p)}`} /></span>
            <span className="min-w-0">
              <span className="block truncate font-medium">{nameOf(p)}</span>
              <span className="muted flex items-center gap-1.5 truncate text-xs"><span title={countryName(p.country)}>{flag(p.country)}</span><Device d={p.device} /><span className="truncate">{p.customerId ? `Customer · ${p.customerOrders} order${p.customerOrders === 1 ? "" : "s"}` : p.isNew ? "First time here" : "Been here before"}</span></span>
            </span>
            <span className="min-w-0"><span className="block truncate">{channelLabel(p.channel)}</span>{p.ad?.campaign && <span className="block truncate text-xs" title={p.ad.campaign.name}>{p.ad.campaign.name}</span>}{p.search && <span className="block truncate text-xs" title={p.search}>{p.search}</span>}<span className="muted block truncate text-xs">landed on {pageTitle(p.landing)}</span></span>
            <span className="inline-flex items-center gap-1" title={`${p.visits} visit${p.visits === 1 ? "" : "s"}, each coloured by how far it got`}>
              {p.steps.slice(-10).map((st, i) => <span key={i} className="inline-block h-3 w-3 rounded-sm" style={{ background: stepColor(st) }} />)}
              <span className="muted ml-1 text-xs">{p.visits}</span>
            </span>
            <span className="min-w-0"><Chip color={stepColor(p.step)}>{stepLabel(p.step)}</Chip>{p.revenue > 0 && <span className="ml-1 text-xs font-medium">{money(p.revenue)}</span>}{p.rage > 0 && <span className="ml-1"><Chip color="var(--st-critical)">Rage clicks</Chip></span>}</span>
            <span className="text-right text-xs tabular-nums">{when(p.lastSeen)}{p.recorded > 0 && <span className="lv-rec" title={`${p.recorded} recording${p.recorded === 1 ? "" : "s"}`}>▶</span>}</span>
          </div>
        ))}
        {!people.length && <div className="muted px-4 py-8 text-center text-sm">Nobody matches these filters in these dates.{filtered && <> <button className="lv-link" onClick={() => go({ dev: null, src: null, pg: null, cc: null, who: null, st: null })}>Clear filters</button></>}</div>}
        {pages > 1 && (
          <div className="flex items-center justify-between border-t border-[var(--grid)] px-3.5 py-2 text-xs">
            <span className="muted">{num(page * per + 1)}–{num(Math.min(total, (page + 1) * per))} of {num(total)}</span>
            <span className="flex gap-2">
              <button className="lv-btn" disabled={page === 0} onClick={() => go({ p: page > 1 ? String(page) : null })}>← Newer</button>
              <button className="lv-btn" disabled={page + 1 >= pages} onClick={() => go({ p: String(page + 2) })}>Older →</button>
            </span>
          </div>
        )}
      </section>
      <p className="muted text-xs">Squares under Visits: one per visit, grey just looked, blue viewed a product, amber added to cart, orange reached checkout, green bought. Click anyone to watch their visit or open their record.</p>

      {selected && <Drawer p={selected} pageTitle={pageTitle} onClose={() => setSel(null)} />}
    </div>
  );
}

function busiest(h: number[]) {
  const i = h.indexOf(Math.max(...h));
  if (h[i] <= 0) return "–";
  const f = (x: number) => `${x % 12 === 0 ? 12 : x % 12}${x < 12 || x === 24 ? "am" : "pm"}`;
  return `${f(i)}–${f((i + 1) % 24)}`;
}

function Attention({ b, vf, toggle }: { b: Board; vf: VisitorFilters; toggle: (k: "st" | "who", v: string) => void }) {
  const items: { key: string; on: boolean; color: string; go: () => void; text: React.ReactNode }[] = [];
  if (b.left) items.push({ key: "left", on: vf.st === "left", color: STEP.cart.color, go: () => toggle("st", "left"), text: <><b>{num(b.left)}</b> added to cart but didn&apos;t buy</> });
  if (b.rage) items.push({ key: "rage", on: vf.st === "rage", color: "var(--st-critical)", go: () => toggle("st", "rage"), text: <><b>{num(b.rage)}</b> rage-clicked <span className="muted">(clicked the same spot again and again)</span></> });
  if (b.customers && vf.who !== "customers") items.push({ key: "cu", on: false, color: "var(--series-3)", go: () => toggle("who", "customers"), text: <><b>{num(b.customers)}</b> past {b.customers === 1 ? "customer" : "customers"} came back</> });
  if (vf.who === "customers") items.push({ key: "cu", on: true, color: "var(--series-3)", go: () => toggle("who", "customers"), text: <>Showing past customers only</> });
  if (!items.length) return null;
  return (
    <div className="card has-corner flex flex-wrap items-center gap-2 px-3 py-2">
      <span className="text-xs font-semibold">Worth a look</span>
      {items.map((i) => <button key={i.key} className={`lv-alert${i.on ? " on" : ""}`} onClick={i.go}><Dot color={i.color} /><span>{i.text}</span></button>)}
      <InfoTip corner term="visitorsAttention" />
    </div>
  );
}

type BarRow = { key: string; label: string; sub?: string; n: number; href?: string };
function Bars({ rows, active, onPick }: { rows: BarRow[]; active: string | null; onPick: (k: string) => void }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <ul className="py-1">
      {rows.map((r) => (
        <li key={r.key}>
          <button className={`lv-bar${active === r.key ? " on" : ""}`} onClick={() => onPick(r.key)} title={r.sub ?? r.label}>
            <span className="lv-fill" style={{ width: `${(r.n / max) * 100}%` }} />
            <span className="relative min-w-0 flex-1 truncate">{r.label}</span>
            <span className="relative tabular-nums font-medium">{num(r.n)}</span>
          </button>
        </li>
      ))}
      {!rows.length && <li className="muted px-4 py-4 text-sm">Nobody matches.</li>}
    </ul>
  );
}
function Breakdown({ title, term, rows, active, onPick }: { title: string; term: TermKey; rows: BarRow[]; active: string | null; onPick: (k: string) => void }) {
  const link = rows.find((r) => r.key === active) ?? rows[0];
  return (
    <section className="card flush flex min-w-0 flex-col">
      <div className="panel-head"><h2 className="section">{title}</h2><InfoTip term={term} /></div>
      <Bars rows={rows.slice(0, 8)} active={active} onPick={onPick} />
      {rows.length > 0 && <div className="muted mt-auto border-t border-[var(--grid)] px-3.5 py-1.5 text-xs">Click a row to show only those people{link?.href ? <> · <Link className="lv-link" href={link.href}>open {link.label} page →</Link></> : null}</div>}
    </section>
  );
}

const JOURNEY: [number, string][] = [[1, "Arrived"], [3, "Product"], [4, "Cart"], [6, "Checkout"], [10, "Bought"]];

function Drawer({ p, pageTitle, onClose }: { p: Person; pageTitle: (path: string) => string; onClose: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const ch = channelHref(p.channel, "");
  return (
    <>
      <div className="lv-scrim" onClick={onClose} />
      <aside className="lv-drawer" role="dialog" aria-label={nameOf(p)}>
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">{nameOf(p)}</h2>
            <div className="muted mt-0.5 text-xs">{p.customerId ? `Customer · ${p.customerOrders} order${p.customerOrders === 1 ? "" : "s"}` : p.isNew ? "First time here" : "Been here before"} · {flag(p.country)} {countryName(p.country)} · {p.device === "desktop" ? "Computer" : "Phone"}{p.browser ? ` · ${p.browser}` : ""}</div>
          </div>
          <button className="lv-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="space-y-4 overflow-y-auto px-4 py-3">
          <div className="grid grid-cols-2 gap-2">
            {p.lastRecordedId
              ? <Link className="lv-action primary" href={`/site/sessions/${p.lastRecordedId}`}>▶ Watch {p.recorded > 1 ? "latest visit" : "their visit"}</Link>
              : <Link className="lv-action" href={`/site/sessions/${p.lastSessionId}`}>Their latest visit</Link>}
            <Link className="lv-action" href={`/site/visitors/${p.id}`}>All their visits</Link>
            {p.customerId && <Link className="lv-action" href={`/customers/${p.customerId}`}>Customer record</Link>}
            {p.lastOrderId && <Link className="lv-action" href={`/orders/${p.lastOrderId}`}>Their order{p.revenue ? ` (${money(p.revenue)})` : ""}</Link>}
            <AddToList kind="visitor" id={p.id} label="Add to a list" className="lv-action" />
          </div>
          <div>
            <div className="lv-steps">
              {JOURNEY.map(([min, label]) => <div key={label} className={p.step >= min ? "done" : ""}><span />{label}</div>)}
            </div>
            <p className="muted mt-1.5 text-xs">Furthest they got in these dates.</p>
          </div>
          <dl className="lv-facts">
            <dt>Came from</dt><dd>{ch ? <Link className="rec-link" href={ch}>{channelLabel(p.channel)}</Link> : channelLabel(p.channel)} <span className="muted text-xs">(latest visit)</span>{p.search && <span className="block text-xs">{p.search}</span>}</dd>
            {p.ad?.campaign && <><dt>Campaign</dt><dd><Link className="rec-link" href={p.ad.campaign.href}>{p.ad.campaign.name}</Link></dd></>}
            {p.ad?.adGroup && <><dt>{p.ad.adGroup.label}</dt><dd><Link className="rec-link" href={p.ad.adGroup.href}>{p.ad.adGroup.name}</Link></dd></>}
            <dt>Landed on</dt><dd>{pageTitle(p.landing)}<span className="muted block truncate text-xs">{p.landing}</span></dd>
            <dt>Visits</dt><dd>{p.visits} in these dates · {p.pages} page{p.pages === 1 ? "" : "s"} · {dur(p.engagedMs)} on site</dd>
            <dt>First seen</dt><dd>{when(p.firstSeen)}</dd>
            <dt>Last seen</dt><dd>{when(p.lastSeen)}</dd>
            {p.orders > 0 && <><dt>Bought</dt><dd>{p.orders} order{p.orders === 1 ? "" : "s"} in these dates{p.revenue ? ` · ${money(p.revenue)}` : ""}</dd></>}
            {p.rage > 0 && <><dt>Trouble</dt><dd style={{ color: "var(--bad-text)" }}>{p.rage} rage click{p.rage === 1 ? "" : "s"}</dd></>}
            <dt>Recordings</dt><dd>{p.recorded ? `${p.recorded} of their ${p.visits} visit${p.visits === 1 ? "" : "s"}` : "None"}</dd>
          </dl>
        </div>
      </aside>
    </>
  );
}
