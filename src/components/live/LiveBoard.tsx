"use client";
import { PageTitle } from "@/components/PageTitle";
// The Live now page: who is on the site right now, what they are doing, and how today is going.
// The server sends one snapshot (lib/site/live.ts); this re-reads it every 10 seconds while the tab is open
// and does every filter and count in the browser, so clicking around costs the database nothing.
import Link from "next/link";
import { AddToList } from "@/components/lists/AddToList";
import { useEntryState } from "@/components/back/useEntryState";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { channelLabel } from "@/lib/channels";
import { channelHref } from "@/lib/marketing-links";
import type { LiveData, LiveStatus, LiveVisitor, Pace } from "@/lib/site/live";
import { Select } from "@/components/ui/Select";
import { InfoTip } from "@/components/ui/InfoTip";
import type { TermKey } from "@/lib/glossary";
import { BotBadge } from "@/components/site/BotBadge";
import { MAYBE_AT } from "@/lib/bot-levels";

const POLL_MS = 10_000;
type Who = "all" | "new" | "returning" | "customers";
type Stage = "all" | LiveStatus | "trouble";
type Filters = { win: 5 | 30; device: "all" | "mobile" | "desktop"; source: string; who: Who; stage: Stage; page: string | null; country: string | null };
const NO_FILTERS: Filters = { win: 5, device: "all", source: "all", who: "all", stage: "all", page: null, country: null };

const STATUS: Record<LiveStatus, { label: string; color: string; term: TermKey }> = {
  browsing: { label: "Just looking", color: "var(--series-7)", term: "liveBrowsing" },
  product: { label: "Looking at products", color: "var(--series-1)", term: "liveProduct" },
  cart: { label: "Has a cart", color: "var(--st-warn)", term: "liveCart" },
  checkout: { label: "In checkout", color: "var(--st-serious)", term: "liveCheckout" },
  bought: { label: "Bought", color: "var(--st-good)", term: "liveBought" },
};
const ORDER: LiveStatus[] = ["browsing", "product", "cart", "checkout", "bought"];
const RANK: Record<LiveStatus, number> = { browsing: 0, product: 1, cart: 2, checkout: 3, bought: 4 };

const money = (v: number, cents = false) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 });
const num = (v: number) => Math.round(v).toLocaleString("en-US");
function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}
const time = (t: number) => new Date(t).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
function flag(c: string | null) {
  if (!c || !/^[A-Z]{2}$/.test(c) || c === "XX" || c === "T1") return "🌐";
  return String.fromCodePoint(...[...c].map((x) => 0x1f1e6 + x.charCodeAt(0) - 65));
}
const COUNTRY = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
const countryName = (c: string | null) => { if (!c) return "Unknown"; try { return COUNTRY?.of(c) ?? c; } catch { return c; } };
const deviceName = (d: string) => (d === "mobile" ? "Phone" : "Computer");

function Device({ d }: { d: string }) {
  return d === "mobile"
    ? <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Phone"><rect x="4" y="1.5" width="8" height="13" rx="1.5" /><path d="M7 12.5h2" /></svg>
    : <svg width="13" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label="Computer"><rect x="1.5" y="2.5" width="13" height="9" rx="1" /><path d="M5.5 14h5" /></svg>;
}
function Dot({ color, pulse = false }: { color: string; pulse?: boolean }) {
  return <span className={`lv-dot${pulse ? " lv-pulse" : ""}`} style={{ background: color }} />;
}
function Chip({ color, children }: { color?: string; children: React.ReactNode }) {
  return <span className="lv-chip" style={color ? { color, borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 8%, transparent)` } : undefined}>{children}</span>;
}

function useNow(start: number, every = 1000) {
  const [n, setN] = useState(start); // same on the server and the first browser render
  useEffect(() => { setN(Date.now()); const t = setInterval(() => setN(Date.now()), every); return () => clearInterval(t); }, [every]);
  return n;
}

/** Re-read the snapshot every 10 seconds while the tab is visible and not paused. */
function useLive(initial: LiveData, paused: boolean, fetcher?: () => Promise<LiveData>) {
  const [data, setData] = useState(initial);
  const [fail, setFail] = useState(false);
  const [gotAt, setGotAt] = useState(initial.at);
  const busy = useRef(false);
  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const d = fetcher ? await fetcher() : await fetch("/api/live", { cache: "no-store" }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<LiveData>; });
      setData(d); setFail(false); setGotAt(Date.now());
    } catch { setFail(true); } finally { busy.current = false; }
  }, [fetcher]);
  useEffect(() => {
    if (paused) return;
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const t = setInterval(tick, POLL_MS);
    const onShow = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [paused, load]);
  return { data, fail, gotAt, reload: load };
}

function applyFilters(vs: LiveVisitor[], f: Filters, at: number, skip?: keyof Filters) {
  return vs.filter((v) =>
    v.lastAt >= at - f.win * 60_000 &&
    (skip === "device" || f.device === "all" || v.device === f.device) &&
    (skip === "source" || f.source === "all" || v.channel === f.source) &&
    (skip === "who" || f.who === "all" || (f.who === "new" ? !v.returning : f.who === "returning" ? v.returning : v.known)) &&
    (skip === "stage" || f.stage === "all" || (f.stage === "trouble" ? v.rage > 0 : v.status === f.stage)) &&
    (skip === "page" || !f.page || v.page === f.page) &&
    (skip === "country" || !f.country || (v.country ?? "") === f.country));
}

export function LiveBoard({ initial, fetcher }: { initial: LiveData; fetcher?: () => Promise<LiveData> }) {
  const [paused, setPaused] = useState(false);
  const { data, fail, gotAt } = useLive(initial, paused, fetcher);
  const now = useNow(initial.at);
  const [f, setF] = useEntryState<Filters>("live.filters", NO_FILTERS); // kept when you come back with a back button
  const [sel, setSel] = useEntryState<string | null>("live.person", null);
  const [tab, setTab] = useEntryState<"people" | "feed">("live.tab", "people");
  const [sort, setSort] = useEntryState<"recent" | "furthest" | "longest">("live.sort", "recent");
  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }));

  const shown = useMemo(() => applyFilters(data.visitors, f, data.at), [data, f]);
  const inWindow = useMemo(() => data.visitors.filter((v) => v.lastAt >= data.at - f.win * 60_000), [data, f.win]);
  const sorted = useMemo(() => [...shown].sort((a, b) => sort === "furthest" ? RANK[b.status] - RANK[a.status] || b.lastAt - a.lastAt : sort === "longest" ? (b.lastAt - b.startedAt) - (a.lastAt - a.startedAt) : b.lastAt - a.lastAt), [shown, sort]);
  const byStatus = useMemo(() => { const c = Object.fromEntries(ORDER.map((s) => [s, 0])) as Record<LiveStatus, number>; for (const v of applyFilters(data.visitors, f, data.at, "stage")) c[v.status]++; return c; }, [data, f]);
  const selected = sel ? data.visitors.find((v) => v.id === sel) ?? null : null;
  const filtered = f.device !== "all" || f.source !== "all" || f.who !== "all" || f.stage !== "all" || f.page || f.country;

  const sources = useMemo(() => {
    const m = new Map<string, number>();
    for (const v of inWindow) m.set(v.channel, (m.get(v.channel) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [inWindow]);
  const pageTitle = (p: string) => data.visitors.find((v) => v.page === p)?.pageTitle ?? p;
  const filterNames: [string, () => void][] = [
    ...(f.stage !== "all" ? [[f.stage === "trouble" ? "Rage-clicking" : STATUS[f.stage].label, () => set({ stage: "all" })] as [string, () => void]] : []),
    ...(f.page ? [[`On ${pageTitle(f.page)}`, () => set({ page: null })] as [string, () => void]] : []),
    ...(f.country ? [[`In ${countryName(f.country)}`, () => set({ country: null })] as [string, () => void]] : []),
  ];
  const lag = now - gotAt;

  return (
    <div className="lv space-y-3">
      {/* Title row */}
      <div className="page-head">
        <div className="flex items-center gap-2">
          <PageTitle>Live now</PageTitle>
          <span className="lv-live">
            <Dot color={paused ? "var(--text-secondary)" : fail ? "var(--st-critical)" : "var(--st-good)"} pulse={!paused && !fail} />
            {paused ? "Paused" : fail ? "Can't reach the server, retrying" : `Updated ${ago(lag)} ago`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="seg" role="group" aria-label="Who counts as on the site">
            <button className={f.win === 5 ? "on" : ""} onClick={() => set({ win: 5 })}>Last 5 min</button>
            <button className={f.win === 30 ? "on" : ""} onClick={() => set({ win: 30 })}>Last 30 min</button>
          </div>
          <button className="lv-btn" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>{paused ? "▶ Resume" : "❚❚ Pause"}</button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Select ariaLabel="Device" prefix="Device" value={f.device} onChange={(v) => set({ device: v as Filters["device"] })} options={[{ value: "all", label: "All" }, { value: "mobile", label: "Phone & tablet" }, { value: "desktop", label: "Computer" }]} />
        <Select ariaLabel="Came from" prefix="Came from" value={f.source} onChange={(v) => set({ source: v })} wide options={[{ value: "all", label: "Anywhere" }, ...sources.map(([c, n]) => ({ value: c, label: channelLabel(c), hint: `${n} on site` }))]} />
        <Select ariaLabel="Visitors" prefix="Visitors" value={f.who} onChange={(v) => set({ who: v as Who })} options={[{ value: "all", label: "Everyone" }, { value: "new", label: "First visit" }, { value: "returning", label: "Been here before" }, { value: "customers", label: "Past customers" }]} />
        {filterNames.map(([label, clear]) => <button key={label} className="lv-filter" onClick={clear} title="Remove this filter">{label} <span aria-hidden>×</span></button>)}
        {filtered && <button className="lv-link text-xs" onClick={() => setF({ ...NO_FILTERS, win: f.win })}>Clear filters</button>}
      </div>

      {/* Headline numbers: each one filters the list */}
      <div className="kpis grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
        <div className={`lv-kpi has-corner${f.stage === "all" ? " on" : ""}`}>
          <button className="lv-hit" onClick={() => set({ stage: "all" })} aria-label="Show everyone on the site" />
          <div className="muted label-row text-xs"><span className="lbl">On site now</span></div>
          <div className="lv-big">{num(ORDER.reduce((a, s) => a + byStatus[s], 0))}</div>
          <div className="muted text-xs">{f.win === 5 ? "active in the last 5 min" : "active in the last 30 min"}</div>
          <InfoTip corner term="liveNow" />
        </div>
        {(["product", "cart", "checkout"] as LiveStatus[]).map((s) => {
          const cartSum = s === "checkout" ? applyFilters(data.visitors, f, data.at, "stage").filter((v) => v.status === "checkout").reduce((a, v) => a + (v.cartValue ?? 0), 0) : 0;
          return (
            <div key={s} className={`lv-kpi has-corner${f.stage === s ? " on" : ""}`}>
              <button className="lv-hit" onClick={() => set({ stage: f.stage === s ? "all" : s })} aria-label={`Show only people: ${STATUS[s].label}`} />
              <div className="muted label-row text-xs"><Dot color={STATUS[s].color} /><span className="lbl">{STATUS[s].label}</span></div>
              <div className="lv-big">{byStatus[s]}</div>
              <div className="muted text-xs">{s === "checkout" && cartSum > 0 ? `${money(cartSum)} in their carts` : "click to see who"}</div>
              <InfoTip corner term={STATUS[s].term} />
            </div>
          );
        })}
        <OrdersKpi p={data.pace.orders} sales={data.pace.sales} weekday={data.weekday} />
      </div>

      <Attention vs={inWindow} f={f} set={set} />

      <div className="grid gap-3 lg:grid-cols-3">
        <PacePanel data={data} />
        <OrdersPanel data={data} onVisit={setSel} now={now} />
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-3">
      <section className="card flush min-w-0 lg:col-span-2">
        <div className="panel-head">
          <div className="flex items-center gap-3">
            <div className="lv-tabs" role="tablist">
              <button role="tab" aria-selected={tab === "people"} className={tab === "people" ? "on" : ""} onClick={() => setTab("people")}>People on the site <span className="lv-count">{shown.length}</span></button>
              <button role="tab" aria-selected={tab === "feed"} className={tab === "feed" ? "on" : ""} onClick={() => setTab("feed")}>What they&apos;re doing</button>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {tab === "people" && <Select ariaLabel="Sort" prefix="Sort" value={sort} onChange={(v) => setSort(v as typeof sort)} options={[{ value: "recent", label: "Latest activity" }, { value: "furthest", label: "Closest to buying" }, { value: "longest", label: "Longest on site" }]} />}
            <InfoTip term="livePeople" />
          </div>
        </div>
        {tab === "people" ? <PeopleList vs={sorted} now={now} onPick={setSel} selected={sel} /> : <Feed vs={shown} onPick={setSel} />}
        {!shown.length && <div className="muted px-4 py-8 text-center text-sm">{inWindow.length ? "Nobody on the site matches these filters right now." : `Nobody has been on the site in the last ${f.win} minutes.`}{filtered && <> <button className="lv-link" onClick={() => setF({ ...NO_FILTERS, win: f.win })}>Clear filters</button></>}{f.win === 5 && <> <button className="lv-link" onClick={() => set({ win: 30 })}>Look at the last 30 minutes</button></>}</div>}
      </section>

        {/* Breakdowns: each row filters the page */}
        <div className="space-y-3">
        <Breakdown title="Pages people are on" term="livePages" rows={count(applyFilters(data.visitors, f, data.at, "page"), (v) => v.page).map(([p, n]) => ({ key: p, label: pageTitle(p), sub: p, n }))} active={f.page} onPick={(k) => set({ page: f.page === k ? null : k })} empty="Nobody on a page right now." />
        <Breakdown title="Where they came from" term="liveSources" rows={count(applyFilters(data.visitors, f, data.at, "source"), (v) => v.channel).map(([c, n]) => ({ key: c, label: channelLabel(c), n, href: channelHref(c, "") ?? undefined }))} active={f.source === "all" ? null : f.source} onPick={(k) => set({ source: f.source === k ? "all" : k })} empty="No visits right now." />
        <GeoPanel vs={applyFilters(data.visitors, f, data.at, "country")} active={f.country} onPick={(k) => set({ country: f.country === k ? null : k })} device={f.device} onDevice={(d) => set({ device: f.device === d ? "all" : d })} />
              </div>
      </div>

      {selected && <Drawer v={selected} now={now} onClose={() => setSel(null)} />}
    </div>
  );
}

function count(vs: LiveVisitor[], key: (v: LiveVisitor) => string) {
  const m = new Map<string, number>();
  for (const v of vs) m.set(key(v), (m.get(key(v)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function vsUsual(soFar: number, usual: number) {
  if (usual < 1) return null;
  const d = soFar / usual - 1;
  return { pct: Math.round(Math.abs(d) * 100), up: d >= 0 };
}

function OrdersKpi({ p, sales, weekday }: { p: Pace; sales: Pace; weekday: string }) {
  const c = vsUsual(p.soFar, p.typicalSoFar);
  return (
    <div className="lv-kpi has-corner col-span-2 sm:col-span-1 lg:col-span-2">
      <a href="#lv-orders" className="lv-hit" aria-label="See today's orders" />
      <div className="muted label-row text-xs"><span className="lbl">Orders today</span></div>
      <div className="flex items-baseline gap-2"><span className="lv-big">{num(p.soFar)}</span><span className="text-sm font-medium">{money(sales.soFar)}</span></div>
      <div className="text-xs">{c ? <><span style={{ color: c.up ? "var(--good-text)" : "var(--bad-text)" }}>{c.up ? "▲" : "▼"} {c.pct}% {c.up ? "ahead of" : "behind"}</span><span className="muted"> a usual {weekday} by now</span></> : <span className="muted">No usual day to compare yet</span>}</div>
      <InfoTip corner term="liveOrders" />
    </div>
  );
}

function Attention({ vs, f, set }: { vs: LiveVisitor[]; f: Filters; set: (p: Partial<Filters>) => void }) {
  const checkout = vs.filter((v) => v.status === "checkout");
  const cartValue = checkout.reduce((a, v) => a + (v.cartValue ?? 0), 0);
  const trouble = vs.filter((v) => v.rage > 0);
  const customers = vs.filter((v) => v.known);
  const bigCart = [...checkout].sort((a, b) => (b.cartValue ?? 0) - (a.cartValue ?? 0))[0];
  const items: { key: string; text: React.ReactNode; color: string; on: boolean; go: () => void }[] = [];
  if (checkout.length) items.push({ key: "co", color: STATUS.checkout.color, on: f.stage === "checkout", go: () => set({ stage: f.stage === "checkout" ? "all" : "checkout" }), text: <><b>{checkout.length}</b> {checkout.length === 1 ? "person is" : "people are"} in checkout{cartValue ? <> with <b>{money(cartValue)}</b> in carts</> : null}{bigCart?.cartValue && checkout.length > 1 ? <span className="muted"> · biggest {money(bigCart.cartValue)}</span> : null}</> });
  if (trouble.length) items.push({ key: "tr", color: "var(--st-critical)", on: f.stage === "trouble", go: () => set({ stage: f.stage === "trouble" ? "all" : "trouble" }), text: <><b>{trouble.length}</b> {trouble.length === 1 ? "person is" : "people are"} rage-clicking <span className="muted">(clicking the same spot again and again)</span></> });
  if (customers.length) items.push({ key: "cu", color: "var(--series-3)", on: f.who === "customers", go: () => set({ who: f.who === "customers" ? "all" : "customers" }), text: <><b>{customers.length}</b> past {customers.length === 1 ? "customer is" : "customers are"} back on the site</> });
  if (!items.length) return null;
  return (
    <div className="card has-corner flex flex-wrap items-center gap-2 px-3 py-2">
      <span className="text-xs font-semibold">Worth a look</span>
      {items.map((i) => <button key={i.key} className={`lv-alert${i.on ? " on" : ""}`} onClick={i.go}><Dot color={i.color} /><span>{i.text}</span></button>)}
      <InfoTip corner term="liveAttention" />
    </div>
  );
}

/** Running total today vs a usual day, drawn as two lines. */
function PacePanel({ data }: { data: LiveData }) {
  const [m, setM] = useState<"orders" | "sales" | "visitors">("orders");
  const p = data.pace[m];
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const el = ref.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }, []);
  const h = 250, padL = 44, padR = 10, padT = 10, padB = 22;
  const nowX = data.hour + data.minute / 60;
  const max = Math.max(1, ...p.typical, ...p.today) * 1.08;
  const x = (hr: number) => padL + (hr / 24) * (w - padL - padR);
  const y = (v: number) => padT + (1 - v / max) * (h - padT - padB);
  // Points at the end of each hour; today's last point is "now".
  const typPts = [[0, 0], ...p.typical.map((v, i) => [i + 1, v])] as [number, number][];
  const todayPts = [[0, 0], ...p.today.slice(0, data.hour).map((v, i) => [i + 1, v]), [nowX, p.soFar]] as [number, number][];
  const path = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? "L" : "M"}${x(a).toFixed(1)},${y(b).toFixed(1)}`).join("");
  const fmtV = (v: number) => (m === "sales" ? money(v) : num(v));
  const c = vsUsual(p.soFar, p.typicalSoFar);
  const projected = p.typicalSoFar > 0 && p.soFar > 0 ? (p.soFar / p.typicalSoFar) * p.typicalDay : null;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const hv = hover == null ? null : { hr: hover, typ: interp(typPts, hover), today: hover <= nowX ? interp(todayPts, hover) : null };
  const noun = m === "orders" ? "orders" : m === "sales" ? "in sales" : "visits";
  return (
    <section className="card flush min-w-0 lg:col-span-2">
      <div className="panel-head">
        <h2 className="section">Today vs a usual {data.weekday}</h2>
        <div className="flex items-center gap-2">
          <div className="seg" role="group" aria-label="Measure">
            {(["orders", "sales", "visitors"] as const).map((k) => <button key={k} className={m === k ? "on" : ""} onClick={() => setM(k)}>{k === "orders" ? "Orders" : k === "sales" ? "Sales" : "Visits"}</button>)}
          </div>
          <InfoTip term="livePace" extra={`Compared with ${p.basis}.`} />
        </div>
      </div>
      <div className="panel-body">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <div><span className="text-xl font-semibold">{fmtV(p.soFar)}</span> <span className="muted">{noun} so far</span></div>
          <div className="text-sm">{c ? <span style={{ color: c.up ? "var(--good-text)" : "var(--bad-text)" }}>{c.up ? "▲" : "▼"} {c.pct}% {c.up ? "ahead of" : "behind"} usual</span> : null} <span className="muted">(usual by now: {fmtV(p.typicalSoFar)})</span></div>
          {projected != null && <div className="text-sm"><span className="muted">Heading for about </span><b>{fmtV(projected)}</b><span className="muted"> today · a usual {data.weekday} ends at {fmtV(p.typicalDay)}</span></div>}
        </div>
        <div ref={ref} className="relative mt-2" onMouseLeave={() => setHover(null)} onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const hr = ((e.clientX - r.left - padL) / (w - padL - padR)) * 24; setHover(hr >= 0 && hr <= 24 ? hr : null); }}>
          <svg width={w} height={h} role="img" aria-label={`Running total of ${noun} today compared with a usual day`}>
            {ticks.map((t, i) => <g key={i}><line x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} stroke="var(--grid)" /><text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="var(--text-secondary)">{m === "sales" ? `$${t >= 1000 ? `${Math.round(t / 100) / 10}k` : Math.round(t)}` : Math.round(t)}</text></g>)}
            {[0, 6, 12, 18, 24].map((hr) => <text key={hr} x={x(hr)} y={h - 6} textAnchor={hr === 0 ? "start" : hr === 24 ? "end" : "middle"} fontSize="10" fill="var(--text-secondary)">{hr % 24 === 0 ? "12am" : hr === 12 ? "12pm" : hr < 12 ? `${hr}am` : `${hr - 12}pm`}</text>)}
            <path d={path(typPts)} fill="none" stroke="var(--text-secondary)" strokeWidth="1.5" strokeDasharray="4 3" opacity=".7" />
            <path d={`${path(todayPts)}L${x(nowX)},${y(0)}L${x(0)},${y(0)}Z`} fill="var(--series-1)" opacity=".08" />
            <path d={path(todayPts)} fill="none" stroke="var(--series-1)" strokeWidth="2" />
            <circle cx={x(nowX)} cy={y(p.soFar)} r="4" fill="var(--series-1)" stroke="var(--surface-1)" strokeWidth="2" />
            {hv && <line x1={x(hv.hr)} x2={x(hv.hr)} y1={padT} y2={h - padB} stroke="var(--border-strong)" />}
          </svg>
          {hv && (
            <div className="lv-tip" style={{ left: Math.min(Math.max(x(hv.hr) + 10, 0), w - 170), top: 8 }}>
              <b>By {hourLabel(hv.hr)}</b>
              {hv.today != null && <div><span className="lv-key" style={{ background: "var(--series-1)" }} />Today: {fmtV(hv.today)}</div>}
              <div><span className="lv-key lv-key-dash" />Usual: {fmtV(hv.typ)}</div>
            </div>
          )}
          <div className="muted mt-1 flex gap-4 text-xs"><span><span className="lv-key" style={{ background: "var(--series-1)" }} />Today</span><span><span className="lv-key lv-key-dash" />Usual {data.weekday}</span></div>
        </div>
      </div>
    </section>
  );
}
function interp(pts: [number, number][], hr: number) {
  for (let i = 1; i < pts.length; i++) if (pts[i][0] >= hr) { const [a, av] = pts[i - 1], [b, bv] = pts[i]; return b === a ? bv : av + ((hr - a) / (b - a)) * (bv - av); }
  return pts[pts.length - 1][1];
}
function hourLabel(hr: number) {
  const h = Math.floor(hr) % 24, m = Math.floor((hr % 1) * 60 / 15) * 15;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

function OrdersPanel({ data, onVisit, now }: { data: LiveData; onVisit: (sessionId: string) => void; now: number }) {
  const [webOnly, setWebOnly] = useState(false);
  const list = data.orders.filter((o) => !webOnly || o.web).slice(0, 8);
  const total = Math.round(data.pace.orders.soFar);
  return (
    <section id="lv-orders" className="card flush min-w-0">
      <div className="panel-head">
        <h2 className="section">Orders as they come in</h2>
        <div className="flex items-center gap-2">
          <div className="seg" role="group" aria-label="Which orders">
            <button className={!webOnly ? "on" : ""} onClick={() => setWebOnly(false)}>All</button>
            <button className={webOnly ? "on" : ""} onClick={() => setWebOnly(true)}>Website</button>
          </div>
          <InfoTip term="liveJustBought" />
        </div>
      </div>
      <ul>
        {list.map((o, i) => (
          <li key={o.id} className={`lv-order${i === 0 && now - o.at < 120_000 ? " lv-new" : ""}`}>
            <Link href={`/orders/${o.id}`} className="flex min-w-0 flex-1 items-center gap-3">
              <span className="muted w-16 shrink-0 whitespace-nowrap text-xs tabular-nums">{time(o.at)}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{money(o.total, true)} <span className="muted font-normal">· {o.units} item{o.units === 1 ? "" : "s"}</span></span>
                <span className="muted block truncate text-xs">{o.customer ?? "Guest"}{o.firstOrder ? " · first order" : " · repeat customer"} · {o.channel ? channelLabel(o.channel) : o.salesChannel}</span>
              </span>
            </Link>
            {o.sessionId && (data.visitors.some((v) => v.id === o.sessionId)
              ? <button className="lv-mini" title="See how they shopped" onClick={() => onVisit(o.sessionId!)}>Visit</button>
              : <Link className="lv-mini" title="See how they shopped" href={`/site/sessions/${o.sessionId}`}>Visit</Link>)}
          </li>
        ))}
        {!list.length && <li className="muted px-4 py-6 text-center text-sm">No orders yet today.</li>}
      </ul>
      <div className="flex justify-between border-t border-[var(--grid)] px-3.5 py-2 text-xs">
        <span className="muted">{total} today · {data.channelCount} sales channel{data.channelCount === 1 ? "" : "s"} picked at the top</span>
        <Link className="lv-link" href="/?range=today">Today&apos;s summary →</Link>
      </div>
    </section>
  );
}

function PeopleList({ vs, now, onPick, selected }: { vs: LiveVisitor[]; now: number; onPick: (id: string) => void; selected: string | null }) {
  const [limit, setLimit] = useState(50);
  if (!vs.length) return null;
  return (
    <div className="lv-scroll">
      <div className="lv-row lv-head" aria-hidden>
        <span>Person</span><span>Now on</span><span>Step</span><span>Came from</span><span className="text-right">On site</span>
      </div>
      {vs.slice(0, limit).map((v) => {
        const idle = now - v.lastAt;
        return (
          <button key={v.id} className={`lv-row lv-person${selected === v.id ? " on" : ""}`} onClick={() => onPick(v.id)}>
            <span className="flex min-w-0 items-center gap-2">
              <Dot color={idle < 60_000 ? "var(--st-good)" : "var(--border-strong)"} pulse={idle < 20_000} />
              <span className="min-w-0">
                <span className="block truncate font-medium">{v.name}</span>
                <span className="muted flex items-center gap-1.5 truncate text-xs"><span title={countryName(v.country)}>{flag(v.country)}</span><Device d={v.device} /><span className="truncate">{v.known ? `Customer · ${v.orders} order${v.orders === 1 ? "" : "s"}` : v.returning ? "Been here before" : "First visit"}</span>{v.botScore != null && v.botScore >= MAYBE_AT && <BotPct v={v} />}</span>
              </span>
            </span>
            <span className="min-w-0"><span className="block truncate">{v.pageTitle}</span><span className="muted block truncate text-xs">{idle < 60_000 ? "active now" : `last move ${ago(idle)} ago`} · {v.pages} page{v.pages === 1 ? "" : "s"}</span></span>
            <span className="min-w-0"><Chip color={STATUS[v.status].color}>{STATUS[v.status].label}</Chip>{v.cartValue && (v.status === "checkout" || v.status === "cart") ? <span className="ml-1 text-xs font-medium">{money(v.cartValue)}</span> : null}{v.status === "bought" && v.revenue ? <span className="ml-1 text-xs font-medium">{money(v.revenue)}</span> : null}{v.rage > 0 && <span className="ml-1"><Chip color="var(--st-critical)">Rage clicks</Chip></span>}</span>
            <span className="min-w-0"><span className="block truncate">{channelLabel(v.channel)}</span>{(v.search ?? v.campaign) && <span className="muted block truncate text-xs" title={v.search ?? undefined}>{v.search ?? v.campaign}</span>}</span>
            <span className="text-right tabular-nums">{ago(v.lastAt - v.startedAt)}{v.recorded && <span className="lv-rec" title="Recording available">▶</span>}</span>
          </button>
        );
      })}
      {vs.length > limit && <button className="lv-link block w-full py-2 text-center text-xs" onClick={() => setLimit((l) => l + 50)}>Show {Math.min(50, vs.length - limit)} more</button>}
    </div>
  );
}

function Feed({ vs, onPick }: { vs: LiveVisitor[]; onPick: (id: string) => void }) {
  const items = vs.flatMap((v) => v.steps.filter((s) => s.type !== "page_view" || v.steps.length < 4).map((s) => ({ ...s, v }))).sort((a, b) => b.t - a.t).slice(0, 80);
  if (!vs.length) return null;
  const colorOf = (t: string) => t === "checkout_completed" ? STATUS.bought.color : t.startsWith("checkout") || t.endsWith("_submitted") ? STATUS.checkout.color : t.includes("cart") ? STATUS.cart.color : t === "product_viewed" ? STATUS.product.color : t === "rage_click" || t === "js_error" ? "var(--st-critical)" : "var(--text-secondary)";
  return (
    <ul className="lv-scroll">
      {items.map((e, i) => (
        <li key={`${e.v.id}-${e.t}-${i}`}>
          <button className="lv-feed" onClick={() => onPick(e.v.id)}>
            <span className="muted w-16 shrink-0 whitespace-nowrap text-xs tabular-nums">{time(e.t)}</span>
            <Dot color={colorOf(e.type)} />
            <span className="min-w-0 truncate"><b className="font-medium">{e.v.name}</b> <span className="muted">from {channelLabel(e.v.channel)}</span> · {e.label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Breakdown({ title, term, rows, active, onPick, empty }: { title: string; term: TermKey; rows: { key: string; label: string; sub?: string; n: number; href?: string }[]; active: string | null; onPick: (k: string) => void; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <section className="card flush min-w-0">
      <div className="panel-head"><h2 className="section">{title}</h2><InfoTip term={term} /></div>
      <ul className="py-1">
        {rows.slice(0, 8).map((r) => (
          <li key={r.key}>
            <button className={`lv-bar${active === r.key ? " on" : ""}`} onClick={() => onPick(r.key)} title={r.sub ?? r.label}>
              <span className="lv-fill" style={{ width: `${(r.n / max) * 100}%` }} />
              <span className="relative min-w-0 flex-1 truncate">{r.label}</span>
              <span className="relative tabular-nums font-medium">{r.n}</span>
            </button>
          </li>
        ))}
        {!rows.length && <li className="muted px-4 py-4 text-sm">{empty}</li>}
      </ul>
      {rows.length > 0 && <div className="muted border-t border-[var(--grid)] px-3.5 py-1.5 text-xs">Click a row to show only those people{rows[0]?.href ? <> · <Link className="lv-link" href={rows.find((r) => r.key === active)?.href ?? rows[0].href!}>open {rows.find((r) => r.key === active)?.label ?? rows[0].label} page →</Link></> : null}</div>}
    </section>
  );
}

function GeoPanel({ vs, active, onPick, device, onDevice }: { vs: LiveVisitor[]; active: string | null; onPick: (k: string) => void; device: Filters["device"]; onDevice: (d: "mobile" | "desktop") => void }) {
  const rows = count(vs, (v) => v.country ?? "");
  const max = Math.max(1, ...rows.map((r) => r[1]));
  const phones = vs.filter((v) => v.device === "mobile").length, total = Math.max(vs.length, 1);
  return (
    <section className="card flush min-w-0">
      <div className="panel-head"><h2 className="section">Where they are</h2><InfoTip term="liveGeo" /></div>
      {vs.length > 0 && <div className="px-3.5 pt-2.5">
        <div className="lv-split" role="group" aria-label="Device">
          <button className={device === "mobile" ? "on" : ""} style={{ flexGrow: Math.max(phones, 0.6) }} onClick={() => onDevice("mobile")}><Device d="mobile" /> Phone {Math.round((phones / total) * 100)}%</button>
          <button className={device === "desktop" ? "on" : ""} style={{ flexGrow: Math.max(vs.length - phones, 0.6) }} onClick={() => onDevice("desktop")}><Device d="desktop" /> Computer {Math.round(((vs.length - phones) / total) * 100)}%</button>
        </div>
      </div>}
      <ul className="py-1">
        {rows.slice(0, 6).map(([c, n]) => (
          <li key={c}>
            <button className={`lv-bar${active === c ? " on" : ""}`} onClick={() => onPick(c)}>
              <span className="lv-fill" style={{ width: `${(n / max) * 100}%` }} />
              <span className="relative min-w-0 flex-1 truncate">{flag(c || null)} {countryName(c || null)}</span>
              <span className="relative tabular-nums font-medium">{n}</span>
            </button>
          </li>
        ))}
        {!rows.length && <li className="muted px-4 py-4 text-sm">No visits right now.</li>}
      </ul>
    </section>
  );
}

/** The bot chance in the person's row: muted when low, coloured from "maybe" up. Reasons on hover. */
function BotPct({ v }: { v: LiveVisitor }) {
  const s = v.botScore ?? 0;
  const color = s >= MAYBE_AT ? "var(--st-warn)" : undefined;
  return <span className="shrink-0 tabular-nums" style={{ color }} title={`${s}% chance this is a bot${v.botWhy.length ? `:\n• ${v.botWhy.join("\n• ")}` : ""}`}>· bot {s}%</span>;
}

const JOURNEY: [LiveStatus, string][] = [["browsing", "Arrived"], ["product", "Product"], ["cart", "Cart"], ["checkout", "Checkout"], ["bought", "Bought"]];

function Drawer({ v, now, onClose }: { v: LiveVisitor; now: number; onClose: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const idle = now - v.lastAt;
  const ch = channelHref(v.channel, "");
  return (
    <>
      <div className="lv-scrim" onClick={onClose} />
      <aside className="lv-drawer" role="dialog" aria-label={`${v.name}'s visit`}>
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2"><Dot color={idle < 60_000 ? "var(--st-good)" : "var(--border-strong)"} pulse={idle < 20_000} /><h2 className="truncate text-base font-semibold">{v.name}</h2></div>
            <div className="muted mt-0.5 text-xs">{v.known ? `Past customer · ${v.orders} order${v.orders === 1 ? "" : "s"}` : v.returning ? "Has visited before" : "First visit"} · {flag(v.country)} {countryName(v.country)} · {deviceName(v.device)}{v.browser ? ` · ${v.browser}` : ""}</div>
            {v.botScore != null && v.botScore >= MAYBE_AT && <div className="mt-1"><BotBadge score={v.botScore} why={v.botWhy} full /></div>}
          </div>
          <button className="lv-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="space-y-4 overflow-y-auto px-4 py-3">
          <div className="grid grid-cols-2 gap-2">
            {v.recorded
              ? <Link className="lv-action primary" href={`/site/sessions/${v.id}`}>▶ Watch this visit</Link>
              : <span className="lv-action disabled" title="This visit has no recording (it may still be starting)">No recording yet</span>}
            <Link className="lv-action" href={`/site/visitors/${v.visitorId}`}>All their visits</Link>
            {v.customerId && <Link className="lv-action" href={`/customers/${v.customerId}`}>Customer record</Link>}
            {v.orderId && <Link className="lv-action" href={`/orders/${v.orderId}`}>Their order{v.revenue ? ` (${money(v.revenue)})` : ""}</Link>}
            <AddToList kind="session" id={v.id} label="Add visit to a list" className="lv-action" />
            <AddToList kind="visitor" id={v.visitorId} label="Add visitor to a list" className="lv-action" />
          </div>
          {v.recorded && <p className="muted -mt-2 text-xs">The recording plays up to about 10 seconds ago.</p>}

          <div>
            <div className="lv-steps">
              {JOURNEY.map(([s, label]) => <div key={s} className={RANK[v.status] >= RANK[s] ? "done" : ""}><span />{label}</div>)}
            </div>
            {v.cartValue && (v.status === "cart" || v.status === "checkout") ? <div className="mt-1.5 text-xs">Cart: <b>{money(v.cartValue, true)}</b>{v.cartItems ? ` · ${v.cartItems} item${v.cartItems === 1 ? "" : "s"}` : ""}</div> : null}
          </div>

          <dl className="lv-facts">
            <dt>Now on</dt><dd>{v.pageTitle}<span className="muted block text-xs">{v.page}</span></dd>
            <dt>Came from</dt><dd>{ch ? <Link className="rec-link" href={ch}>{channelLabel(v.channel)}</Link> : channelLabel(v.channel)}{v.campaign && <span className="muted block text-xs">{v.campaignHref ? <Link className="rec-link" href={v.campaignHref}>{v.campaign}</Link> : v.campaign}</span>}</dd>
            <dt>Landed on</dt><dd className="truncate">{v.landing}</dd>
            <dt>On site</dt><dd>{ago(v.lastAt - v.startedAt)} · {v.pages} page{v.pages === 1 ? "" : "s"} · last move {ago(idle)} ago</dd>
            {v.rage > 0 && <><dt>Trouble</dt><dd style={{ color: "var(--bad-text)" }}>{v.rage} rage click{v.rage === 1 ? "" : "s"}</dd></>}
            {v.errors > 0 && <><dt>Page errors</dt><dd className="muted">{v.errors} script error{v.errors === 1 ? "" : "s"} on the store&apos;s pages <Link className="lv-link" href="/site/friction">see which →</Link></dd></>}
          </dl>

          <div>
            <h3 className="mb-1.5 text-xs font-semibold">What they did</h3>
            <ol className="lv-trail">
              {v.steps.map((s, i) => <li key={`${s.t}-${i}`}><span className="muted w-16 shrink-0 whitespace-nowrap tabular-nums">{time(s.t)}</span><span className="min-w-0">{s.label}</span></li>)}
              {!v.steps.length && <li className="muted">Steps will show here as they happen.</li>}
            </ol>
            {v.steps.length >= 12 && <Link className="lv-link mt-1 inline-block text-xs" href={`/site/sessions/${v.id}`}>See every step →</Link>}
          </div>
        </div>
      </aside>
    </>
  );
}
