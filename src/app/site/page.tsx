import Link from "next/link";
import { UrlActions } from "@/components/url/UrlText";
import { Shell } from "@/components/Shell";
import { Empty, MiniBar, Note, SiteTabs, Tile, type Status } from "@/components/site/Bits";
import { FunnelViz } from "@/components/site/FunnelViz";
import { FlowViz } from "@/components/site/FlowViz";
import { getFilters, qs } from "@/lib/filters";
import { deviceOf, dur, rate } from "@/lib/site/common";
import { FUNNEL_STAGES, checkoutSteps, exitPages, lastPagesAtStage, overview, pageFlow, pageHealth } from "@/lib/site/queries";
import { InfoTip } from "@/components/ui/InfoTip";
import { vs } from "@/components/Card";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
const band = (v: number, warn: number, bad: number): Status => (v >= bad ? "bad" : v >= warn ? "warn" : "good");

export default async function SiteHealth({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const dev = device === "all" ? null : device;
  const [o, po, leavers, exits, flow, pages, co] = await Promise.all([
    overview(f.range, device), f.compareRange ? overview(f.compareRange, device) : Promise.resolve(null), lastPagesAtStage(f.range, device), exitPages(f.range, device), pageFlow(f.range, device), pageHealth(f.range, device, 14), checkoutSteps(f.range),
  ]);
  const head = (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Website</h1>
        <span className="muted text-sm">Real visitors only · {f.range.from} to {f.range.to}{o.botsHidden ? ` · ${o.botsHidden.toLocaleString()} bot visits hidden` : ""}</span>
      </div>
      <SiteTabs f={f} active="/site" device={device} />
    </>
  );
  if (!o.sessions) {
    return <Shell path="/site" sp={searchParams}>{head}<Empty title="No visits recorded for these dates">Pick a wider date range. Tracking started when the store script was installed on Dec 9, 2026.</Empty></Shell>;
  }
  const s = (k: "sessions" | "bounces" | "rage" | "dead" | "err" | "purchases") => o.daily.map((d) => (k === "sessions" ? d.sessions : rate(d[k], d.sessions)));
  const lcpS = o.lcp == null ? null : o.lcp / 1000;
  const sess = (over: Record<string, string | null>) => `/site/sessions${qs(f, { dev, ...over })}`;
  const maxExit = Math.max(1, ...exits.map((e) => e.exits));
  const maxViews = Math.max(1, ...pages.map((p) => p.views));
  const coTop = Math.max(1, co.started);
  // The same figures for the comparison dates (header "vs"), worked out the same way.
  const was = (k: "sessions" | "purchases" | "bounces" | "rage" | "dead" | "err") => (po && po.sessions ? rate(po[k], po.sessions) : null);
  const lcpWas = po?.lcp == null ? null : po.lcp / 1000;

  return (
    <Shell path="/site" sp={searchParams}>
      {head}

      <section className="kpis grid-cols-2 lg:grid-cols-4">
        <Tile label="Visits" info="siteVisits" value={o.sessions.toLocaleString()} sub={`${o.visitors.toLocaleString()} people · ${o.recorded.toLocaleString()} recorded`} series={s("sessions")} href={sess({})} vs={vs(o.sessions, po?.sessions, "int")} />
        <Tile label="Visits that bought" info="siteBought" value={pct(rate(o.purchases, o.sessions))} sub={`${o.purchases.toLocaleString()} purchases`} series={s("purchases")} href={sess({ show: "purchased" })} vs={vs(rate(o.purchases, o.sessions), was("purchases"), pct, { pts: true })} />
        <Tile label="Left after one page" info="siteBounce" value={pct(rate(o.bounces, o.sessions))} sub="under 10 seconds, no interaction" status={band(rate(o.bounces, o.sessions), 0.55, 0.7)} series={s("bounces")} href={sess({ show: "bounced" })} vs={vs(rate(o.bounces, o.sessions), was("bounces"), pct, { pts: true, good: "down" })} />
        <Tile label="Average time on site" info="siteTime" value={dur(rate(o.engagedMs, o.sessions))} sub={`${(o.pageviews / o.sessions).toFixed(1)} pages per visit`} vs={po?.sessions ? vs(rate(o.engagedMs, o.sessions), rate(po.engagedMs, po.sessions), (n) => dur(n), { pts: false }) : undefined} />
        <Tile label="Visits with a rage click" info="siteRage" value={pct(rate(o.rage, o.sessions))} sub={`${o.rage.toLocaleString()} visits hammered something`} status={band(rate(o.rage, o.sessions), 0.02, 0.06)} series={s("rage")} href={`/site/friction${qs(f, { dev })}`} vs={vs(rate(o.rage, o.sessions), was("rage"), pct, { pts: true, good: "down" })} />
        <Tile label="Visits with a dead click" info="siteDead" value={pct(rate(o.dead, o.sessions))} sub={`${o.dead.toLocaleString()} visits clicked something that did nothing`} status={band(rate(o.dead, o.sessions), 0.08, 0.2)} series={s("dead")} href={`/site/friction${qs(f, { dev })}`} vs={vs(rate(o.dead, o.sessions), was("dead"), pct, { pts: true, good: "down" })} />
        <Tile label="Visits that hit a script error" info="siteErrors" value={pct(rate(o.err, o.sessions))} sub="a piece of the page failed to run" status={band(rate(o.err, o.sessions), 0.05, 0.25)} series={s("err")} href={`/site/friction${qs(f, { dev })}#errors`} vs={vs(rate(o.err, o.sessions), was("err"), pct, { pts: true, good: "down" })} />
        <Tile label="Page load (main content)" info="siteLcp" value={lcpS == null ? "–" : `${lcpS.toFixed(1)}s`} sub={`75% of page loads are this fast or faster`} status={lcpS == null ? null : lcpS <= 2.5 ? "good" : lcpS <= 4 ? "warn" : "bad"} statusLabel={lcpS == null ? undefined : lcpS <= 2.5 ? "Fast" : lcpS <= 4 ? "Slow-ish" : "Slow"} href={`/site/friction${qs(f, { dev })}#speed`} vs={vs(lcpS, lcpWas, (n) => `${n.toFixed(1)}s`, { good: "down" })} />
      </section>

      <section className="card p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="section">Where visitors drop off<InfoTip term="siteFunnel" /></h2>
          <span className="muted text-xs">Each shape is the visits that got at least that far. Click a page under a drop to watch those visits.</span>
        </div>
        <FunnelViz stages={FUNNEL_STAGES} counts={o.funnel} leavers={leavers}
          sessionsHref={(stage, path) => sess({ stage: String(stage), exit: path ?? null })} />
      </section>

      <section className="card p-4">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="section">Inside checkout<InfoTip term="checkoutSteps" /></h2>
          <span className="muted text-xs">Shopify only lets us see the steps here, not clicks or recordings.</span>
        </div>
        {co.started ? (
          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            <div className="space-y-1.5">
              {([["Started checkout", co.started], ["Entered contact details", co.contact], ["Entered address", co.address], ["Chose shipping", co.shipping], ["Entered payment", co.payment], ["Order placed", co.completed]] as [string, number][]).map(([label, v]) => (
                <div key={label} className="grid grid-cols-[11rem_1fr_7rem] items-center gap-3 text-sm">
                  <span>{label}</span>
                  <div className="h-5 rounded bg-[var(--grid)]"><div className="h-5 rounded" style={{ width: `${Math.max(0.5, Math.min(1, v / coTop) * 100)}%`, background: label === "Order placed" ? "var(--st-good)" : "var(--series-1)" }} /></div>
                  <span className="text-right tabular-nums">{v.toLocaleString()} <span className="muted text-xs">{pct(Math.min(1, v / coTop))}</span></span>
                </div>
              ))}
              <p className="muted pt-1 text-xs">Shoppers using Shop Pay, Apple Pay or PayPal skip the middle steps, so those bars can be lower than &quot;Order placed&quot;.</p>
            </div>
            <div>
              <div className="muted mb-1 text-xs">Error messages shoppers saw in checkout</div>
              {co.alerts.length ? co.alerts.map((a) => (
                <div key={a.msg} className="flex justify-between gap-3 border-b border-[var(--grid)] py-1 text-sm"><span className="truncate" title={a.msg}>{a.msg || "(no text)"}</span><span className="muted tabular-nums">{a.sessions}</span></div>
              )) : <div className="muted text-sm">None recorded.</div>}
            </div>
          </div>
        ) : <div className="muted text-sm">No checkouts started in these dates.</div>}
      </section>

      <section className="card p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="section">How visitors move through the site<InfoTip term="pageFlow" /></h2>
          <span className="muted text-xs">First four pages of every visit, and how the visit ended.</span>
        </div>
        <FlowViz rows={flow} />
      </section>

      <div className="grid gap-4 2xl:grid-cols-[1fr_1.6fr]">
        <section className="card p-4">
          <h2 className="section mb-3">Last page before leaving<InfoTip term="exitPages" /></h2>
          <div className="space-y-2">
            {exits.map((e) => (
              <Link key={e.path} href={sess({ exit: e.path })} className="block text-sm hover:opacity-80" title="Watch visits that ended here">
                <div className="flex justify-between gap-3"><span className="flex min-w-0 items-center"><span className="truncate">{e.path}</span><UrlActions url={e.path} /></span><span className="shrink-0 tabular-nums">{e.exits.toLocaleString()} <span className="muted text-xs">left · {pct(rate(e.exits, e.views))} of its visitors</span></span></div>
                <div className="mt-1 h-2 rounded bg-[var(--grid)]"><div className="h-2 rounded" style={{ width: `${(e.exits / maxExit) * 100}%`, background: "var(--series-2)" }} /></div>
              </Link>
            ))}
          </div>
          <p className="muted mt-3 text-xs">Visits that reached checkout are not counted as leaving.</p>
        </section>

        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-3">Page by page<InfoTip term="pageByPage" /></h2>
          <table className="data">
            <thead><tr><th>Page</th><th>Visits</th><th>Left from here</th><th>How far they scroll</th><th className="num">Rage</th><th className="num">Dead</th><th className="num">Loads in</th></tr></thead>
            <tbody>
              {pages.map((p) => (
                <tr key={p.path}>
                  <td className="max-w-[14rem]">
                    <div className="flex min-w-0 items-center"><span className="url-sel truncate" title={p.path}>{p.path}</span><UrlActions url={p.path} /></div>
                    <div className="muted text-xs"><Link className="underline" href={`/site/heatmaps${qs(f, { page: p.path })}`}>Heat map</Link> · <Link className="underline" href={sess({ page: p.path })}>Watch visits</Link></div>
                  </td>
                  <td className="whitespace-nowrap"><MiniBar v={p.views / maxViews} w={48} /> <span className="ml-1">{p.views.toLocaleString()}</span></td>
                  <td className="whitespace-nowrap"><MiniBar v={rate(p.exits, p.views)} color="var(--series-2)" w={48} /> <span className="ml-1">{pct(rate(p.exits, p.views))}</span></td>
                  <td className="whitespace-nowrap">{p.reach == null ? <span className="muted">–</span> : <><MiniBar v={p.reach} color="var(--series-3)" w={48} /> <span className="ml-1">{pct(p.reach)}</span></>}</td>
                  <td className={`num ${p.rage ? "font-semibold text-[var(--bad-text)]" : "muted"}`}>{p.rage || "–"}</td>
                  <td className={`num ${p.dead ? "font-semibold" : "muted"}`}>{p.dead || "–"}</td>
                  <td className="num">{p.lcp == null ? "–" : `${(p.lcp / 1000).toFixed(1)}s`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <Note>
        Visits and drop-off go back to Dec 9, 2026, when tracking was installed. Click positions, heat maps and recordings only exist from the moment this update went live on the store, so those views fill in from then.
        Recordings show everything visitors see and type except card numbers and passwords. Checkout is Shopify&apos;s own page and can&apos;t be recorded; its steps show in the list.
      </Note>
    </Shell>
  );
}
