import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Empty, Note, SiteTabs } from "@/components/site/Bits";
import { getFilters, qs } from "@/lib/filters";
import { deviceOf, rate } from "@/lib/site/common";
import { VITALS, speed, type Vital } from "@/lib/site/queries";
import { InfoTip } from "@/components/ui/InfoTip";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
const show = (k: Vital, v: number | null) => (v == null ? "–" : k === "cls" ? v.toFixed(2) : v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${Math.round(v)}ms`);
const grade = (k: Vital, v: number | null) => (v == null ? null : v <= VITALS[k].good ? "good" : v <= VITALS[k].poor ? "mid" : "poor");
const G = { good: { c: "var(--st-good)", i: "●", l: "Good" }, mid: { c: "var(--st-warn)", i: "▲", l: "Needs work" }, poor: { c: "var(--st-critical)", i: "■", l: "Poor" } };

function Split({ good, mid, poor }: { good: number; mid: number; poor: number }) {
  const t = good + mid + poor;
  if (!t) return <div className="h-2.5 rounded bg-[var(--grid)]" />;
  return (
    <div className="flex h-2.5 gap-[2px] overflow-hidden rounded" title={`${pct(good / t)} good, ${pct(mid / t)} needs work, ${pct(poor / t)} poor`}>
      {good > 0 && <div style={{ width: `${(good / t) * 100}%`, background: G.good.c }} />}
      {mid > 0 && <div style={{ width: `${(mid / t) * 100}%`, background: G.mid.c }} />}
      {poor > 0 && <div style={{ width: `${(poor / t) * 100}%`, background: G.poor.c }} />}
    </div>
  );
}

const VITAL_TERM = { lcp: "vitalLcp", inp: "vitalInp", cls: "vitalCls", ttfb: "vitalTtfb" } as const;

export default async function Speed({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const d = await speed(f.range, device);
  const keys = Object.keys(VITALS) as Vital[];
  const maxLcp = Math.max(1, ...d.pages.map((p) => p.lcp));
  const maxBounce = Math.max(0.01, ...d.buckets.map((b) => rate(b.bounces, b.sessions))), maxCart = Math.max(0.01, ...d.buckets.map((b) => rate(b.carts, b.sessions)));
  return (
    <Shell path="/site" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Speed</h1>
        <span className="muted text-sm">Measured in real visitors&apos; browsers · {d.samples.toLocaleString()} page loads · {f.range.from} to {f.range.to}</span>
      </div>
      <SiteTabs f={f} active="/site/speed" device={device} />
      {!d.samples ? <Empty title="No speed measurements for these dates" /> : (
        <>
          <section className="kpis grid-cols-2 lg:grid-cols-4">
            {keys.map((k) => {
              const v = d.all[k], g = grade(k, v.p75);
              return (
                <div key={k} className="card flex flex-col gap-2 p-4">
                  <div className="flex items-center justify-between gap-2"><span className="muted label-row text-xs"><span className="lbl">{VITALS[k].label}</span><InfoTip term={VITAL_TERM[k]} /></span>{g && <span className="chip"><span style={{ color: G[g].c, fontSize: 9 }} aria-hidden>{G[g].i}</span>{G[g].l}</span>}</div>
                  <div className="text-2xl font-semibold tabular-nums">{show(k, v.p75)}</div>
                  <Split {...v} />
                  <div className="muted text-xs">3 in 4 page loads are this good or better. Target: under {show(k, VITALS[k].good)}.</div>
                </div>
              );
            })}
          </section>
          <div className="muted flex flex-wrap gap-4 text-xs">{(["good", "mid", "poor"] as const).map((g) => <span key={g} className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: G[g].c }} />{G[g].l}</span>)}<span>Bars show the share of page loads in each band (Google&apos;s Core Web Vitals limits).</span></div>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="card p-4">
              <h2 className="section mb-3">Phone vs desktop</h2>
              <div className="space-y-4">
                {d.byDevice.map((r) => (
                  <div key={r.k}>
                    <div className="mb-1 text-sm font-medium">{r.k} <span className="muted text-xs font-normal">{r.samples.toLocaleString()} page loads</span></div>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-4">
                      {keys.map((k) => { const g = grade(k, r.v[k].p75); return (
                        <div key={k}><div className="muted text-xs">{VITALS[k].label}</div><div className="text-sm font-semibold tabular-nums">{show(k, r.v[k].p75)} {g && <span className="text-xs font-normal" style={{ color: G[g].c }}>{G[g].i}</span>} <span className="muted text-xs font-normal">{g ? G[g].l : ""}</span></div><Split {...r.v[k]} /></div>
                      ); })}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="card p-4">
              <h2 className="section mb-1">Does a slow page cost visits?<InfoTip term="slowPageCost" /></h2>
              <p className="muted mb-3 text-xs">Visits grouped by how long their first page took to show its main content.</p>
              <div className="grid grid-cols-[6.5rem_1fr_1fr_4rem] items-center gap-x-3 gap-y-1.5 text-sm">
                <span /><span className="muted text-xs">Left straight away</span><span className="muted text-xs">Added to cart</span><span className="muted text-right text-xs">Visits</span>
                {d.buckets.map((b) => (
                  <div key={b.label} className="contents">
                    <span>{b.label}</span>
                    <span className="flex items-center gap-2"><span className="h-3 flex-1 rounded bg-[var(--grid)]"><span className="block h-3 rounded" style={{ width: `${(rate(b.bounces, b.sessions) / maxBounce) * 100}%`, background: "var(--series-2)" }} /></span><span className="w-9 text-right text-xs tabular-nums">{b.sessions ? pct(rate(b.bounces, b.sessions)) : "–"}</span></span>
                    <span className="flex items-center gap-2"><span className="h-3 flex-1 rounded bg-[var(--grid)]"><span className="block h-3 rounded" style={{ width: `${(rate(b.carts, b.sessions) / maxCart) * 100}%`, background: "var(--series-1)" }} /></span><span className="w-9 text-right text-xs tabular-nums">{b.sessions ? pct(rate(b.carts, b.sessions)) : "–"}</span></span>
                    <span className="muted text-right text-xs tabular-nums">{b.sessions.toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          <section className="card p-4">
            <h2 className="section mb-3">Slowest pages<InfoTip term="vitalLcp" extra="Listed per page: pages need at least five measured loads." /></h2>
            {d.pages.length ? (
              <div className="space-y-1.5">
                {d.pages.map((p) => { const g = grade("lcp", p.lcp)!; return (
                  <div key={p.path} className="grid grid-cols-[minmax(0,18rem)_1fr_9rem_5rem] items-center gap-3 text-sm">
                    <Link className="truncate hover:underline" href={`/site/sessions${qs(f, { page: p.path })}`} title={p.path}>{p.path}</Link>
                    <span className="h-3 rounded bg-[var(--grid)]"><span className="block h-3 rounded" style={{ width: `${(p.lcp / maxLcp) * 100}%`, background: G[g].c }} /></span>
                    <span className="tabular-nums">{show("lcp", p.lcp)} <span className="muted text-xs">{G[g].i} {G[g].l}</span></span>
                    <span className="muted text-right text-xs tabular-nums">{p.samples.toLocaleString()} loads</span>
                  </div>
                ); })}
              </div>
            ) : <div className="muted text-sm">Pages need at least five measured loads to be listed.</div>}
            <p className="muted mt-3 text-xs">Time until the main content shows, for 3 in 4 loads of that page.</p>
          </section>
          <Note>Safari on iPhone does not report these measurements, so phone numbers come mostly from Android and in-app browsers.</Note>
        </>
      )}
    </Shell>
  );
}
