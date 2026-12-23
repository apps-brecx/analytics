import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { TrendChart } from "@/components/TrendChart";
import { getFilters, qs } from "@/lib/filters";
import { HOPS, SEGMENTS, dailyConversion, findLeaks, friction, funnel, landingPages, productFunnel, searches, visitorsVsBuyers, worstDrop, type Segment } from "@/lib/funnel";
import { checkoutSteps } from "@/lib/site/queries";
import { FUNNEL } from "@/lib/events";
import { fmt } from "@/lib/format";
import { SiteTabs } from "@/components/site/Bits";
import { InfoTip } from "@/components/ui/InfoTip";
import { vs } from "@/components/Card";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const rate = (a: number, b: number) => (b ? a / b : 0);


/** A share of checkouts, with a decimal when it is small. */
const share = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

export default async function Funnel({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const by = (one(searchParams.by) as Segment) in SEGMENTS ? (one(searchParams.by) as Segment) : "device";
  const [[all], prevAll, pvb, seg, vb, daily, products, landing, search, fric, co] = await Promise.all([
    funnel(f.range), f.compareRange ? funnel(f.compareRange) : Promise.resolve([]), f.compareRange ? visitorsVsBuyers(f.compareRange) : Promise.resolve(null), funnel(f.range, by),
    visitorsVsBuyers(f.range), dailyConversion(f.range), productFunnel(f.range), landingPages(f.range), searches(f.range), friction(f.range), checkoutSteps(f.range),
  ]);
  const prev = prevAll[0];
  if (!all || !all.steps[0]) {
    return (
      <Shell path="/funnel" sp={searchParams}>
        <PageTitle>Funnel</PageTitle>
        <div className="card p-4 text-sm">No visits recorded for these dates. The funnel fills once the storefront and checkout pixels are installed (see Data quality).</div>
      </Shell>
    );
  }
  const coTop = Math.max(1, co.started);
  const top = all.steps[0];
  const drop = worstDrop(all.steps);
  const cvr = rate(all.steps[9], top);
  const overallHop = HOPS.map(([a, b]) => rate(all.steps[b], all.steps[a]));
  const leaks = findLeaks({ all, seg, by, products, search, fric, landing, overallHop });

  return (
    <Shell path="/funnel" sp={searchParams}>
      <div className="flex items-baseline justify-between">
        <PageTitle>Funnel</PageTitle>
        <span className="muted text-sm">Online store visits (bots removed) · {fmtRange(f.range)}</span>
      </div>
      <SiteTabs f={f} active="/funnel" device="all" showDevice={false} />

      <section className="kpis grid-cols-2 md:grid-cols-4">
        <Stat label="Visitors" v={fmt(vb.visitors, "int")} info="visitors" vs={vs(vb.visitors, pvb?.visitors, "int")} />
        <Stat label="Buyers" v={fmt(vb.buyers, "int")} info="buyers" vs={vs(vb.buyers, pvb?.buyers, "int")} />
        <Stat label="Visitor → buyer" v={fmt(rate(vb.buyers, vb.visitors), "pct")} info="visitorBuyerRate" vs={pvb ? vs(rate(vb.buyers, vb.visitors), rate(pvb.buyers, pvb.visitors), "pct") : undefined} />
        <Stat label="New visitors bought" v={fmt(rate(vb.newBuyers, vb.newVisitors), "pct")} hint={`${fmt(vb.newVisitors, "int")} new visitors`} info="newVisitorsBought" vs={pvb ? vs(rate(vb.newBuyers, vb.newVisitors), rate(pvb.newBuyers, pvb.newVisitors), "pct") : undefined} />
        <Stat label="Visits" v={fmt(vb.sessions, "int")} info="sessions" vs={vs(vb.sessions, pvb?.sessions, "int")} />
        <Stat label="Visits that bought" v={fmt(cvr, "pct")} info="sessionCvr" vs={prev?.steps[0] ? vs(cvr, rate(prev.steps[9], prev.steps[0]), "pct") : undefined} />
        <Stat label="Left after one page" v={fmt(rate(vb.bounces, vb.sessions), "pct")} info="bounceRate" vs={pvb ? vs(rate(vb.bounces, vb.sessions), rate(pvb.bounces, pvb.sessions), "pct", { good: "down" }) : undefined} />
        <Stat label="Carts left" v={fmt(rate(vb.carters - vb.checkouters, vb.carters), "pct")} info="cartsAbandoned" vs={pvb ? vs(rate(vb.carters - vb.checkouters, vb.carters), rate(pvb.carters - pvb.checkouters, pvb.carters), "pct", { good: "down" }) : undefined} />
      </section>

      <section className="card p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="section">Where visitors drop<InfoTip term="funnelSteps" /></h2>
          <span className="text-sm">Biggest loss: <b>{drop.from} → {drop.to}</b>, {fmt(drop.rate, "pct")} leave here</span>
        </div>
        <div className="space-y-1.5">
          {FUNNEL.map((st, i) => {
            const v = all.steps[i], p = prev?.steps[i];
            const hop = i ? rate(v, all.steps[i - 1]) : 1;
            const worst = i === drop.index;
            return (
              <div key={st.step} className="grid grid-cols-[7.5rem_1fr_3.5rem] items-center gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[13rem_1fr_5rem_13rem] sm:gap-y-3">
                <span className={worst ? "font-semibold" : ""}>{st.label}</span>
                <div className="h-6 rounded bg-[var(--grid)]" title={`${fmt(v, "int")} sessions`}>
                  <div className="h-6 rounded" style={{ width: `${Math.max(0.5, rate(v, top) * 100)}%`, background: worst ? "var(--series-2)" : "var(--series-1)" }} />
                </div>
                <span className="text-right tabular-nums">{fmt(v, "int")}</span>
                <span className="muted col-span-3 text-right text-xs tabular-nums sm:col-span-1">
                  {i ? `${fmt(hop, "pct")} continue` : "100%"}
                  {p ? ` · was ${fmt(i ? rate(p, prev!.steps[i - 1]) : 1, "pct")}` : ""}
                </span>
              </div>
            );
          })}
        </div>
        <p className="muted mt-2 text-xs">Each bar is sessions that reached at least that step. Checkout steps come from the Shopify checkout pixel.</p>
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
                  <span className="text-right tabular-nums">{v.toLocaleString()} <span className="muted text-xs">{share(Math.min(1, v / coTop))}</span></span>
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

      {leaks.length > 0 && (
        <section className="card p-4">
          <h2 className="section mb-2">Biggest leaks found</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">{leaks.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <p className="muted mt-2 text-xs">Plain rules over the data below. <Link className="rec-link" href={`/insights${qs(f, {})}`}>Alerts</Link> lists every unusual move and leak.</p>
        </section>
      )}

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="section mr-2">Funnel by<InfoTip term="funnelBy" /></h2>
          <span className="seg" role="group" aria-label="Funnel by">
          {(Object.keys(SEGMENTS) as Segment[]).map((s) => (
            <Link prefetch={false} key={s} href={`/funnel${qs(f, { by: s })}`} className={s === by ? "on" : ""} aria-current={s === by ? "true" : undefined}>{SEGMENTS[s]}</Link>
          ))}
          </span>
        </div>
        <DataTable>
          <thead><tr><th>{SEGMENTS[by]}</th><th className="num">Visits</th>{HOPS.map(([, , l]) => <th key={l} className="num">{l}</th>)}<th className="num">Conversion</th><th className="num">Sales</th><th>Worst step</th></tr></thead>
          <tbody>
            {seg.map((r) => {
              const w = worstDrop(r.steps);
              return (
                <tr key={r.key}>
                  <td className="max-w-[18rem] truncate" title={r.key}>{by === "channel" ? <ChannelLink channel={r.key} keep={qs(f)} /> : by === "device" ? cap(r.key) : r.key}</td>
                  <td className="num">{fmt(r.steps[0], "int")}</td>
                  {HOPS.map(([a, b], j) => {
                    const v = rate(r.steps[b], r.steps[a]);
                    const bad = r.steps[a] >= 30 && v < overallHop[j] * 0.75;
                    return <td key={j} className={`num ${bad ? "font-semibold text-[var(--bad-text)]" : ""}`}>{r.steps[a] ? fmt(v, "pct") : "–"}</td>;
                  })}
                  <td className="num">{fmt(rate(r.steps[9], r.steps[0]), "pct")}</td>
                  <td className="num">{fmt(r.revenue, "money")}</td>
                  <td className="text-xs">{w.from ? `${w.from} → ${w.to} (${fmt(w.rate, "pct")} leave)` : "–"}</td>
                </tr>
              );
            })}
            <tr className="font-medium"><td>All</td><td className="num">{fmt(top, "int")}</td>{overallHop.map((v, j) => <td key={j} className="num">{fmt(v, "pct")}</td>)}<td className="num">{fmt(cvr, "pct")}</td><td className="num">{fmt(all.revenue, "money")}</td><td /></tr>
          </tbody>
        </DataTable>
        <p className="muted mt-2 text-xs">Red = at least 25% worse than the store average for that step (with 30+ sessions).</p>
      </section>

      <section className="card p-4">
        <h2 className="section mb-2">Conversion rates by day<InfoTip label="Conversion rates by day" text="For each day: visits that added to cart, started checkout and purchased, each as a share of that day's visits. From our tracking, bots left out." /></h2>
        <TrendChart fmt="pct" data={daily} series={[{ key: "atcRate", label: "Added to cart", color: "var(--series-1)" }, { key: "checkoutRate", label: "Started checkout", color: "var(--series-2)" }, { key: "cvr", label: "Purchased", color: "var(--series-3)" }]} />
      </section>

      <div className="grid gap-6 2xl:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Site search<InfoTip term="siteSearch" /></h2>
          <DataTable>
            <thead><tr><th>Search</th><th className="num">Searches</th><th className="num">No results</th><th className="num">Then bought</th></tr></thead>
            <tbody>
              {search.map((s) => (
                <tr key={s.q}>
                  <td>{s.q}</td>
                  <td className="num">{fmt(s.searches, "int")}</td>
                  <td className={`num ${s.zero / s.searches > 0.5 ? "font-semibold text-[var(--bad-text)]" : ""}`}>{fmt(rate(s.zero, s.searches), "pct")}</td>
                  <td className="num">{fmt(rate(s.purchases, s.sessions), "pct")}</td>
                </tr>
              ))}
              {!search.length && <tr><td colSpan={4} className="muted">No searches recorded yet.</td></tr>}
            </tbody>
          </DataTable>
        </section>

        <section className="card p-4">
          <h2 className="section mb-2">Rage clicks, dead clicks and errors</h2>
          <p className="text-sm">These are on <Link className="underline" href={`/site/friction${qs(f, {})}`}>Problems</Link>, each with recordings of the visits where it happened and a link to the heat map.</p>
        </section>
      </div>
    </Shell>
  );
}

