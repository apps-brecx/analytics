import Link from "next/link";
import { productHref } from "@/lib/search";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { TrendChart } from "@/components/TrendChart";
import { getFilters, qs } from "@/lib/filters";
import { HOPS, SEGMENTS, dailyConversion, findLeaks, friction, funnel, landingPages, productFunnel, searches, visitorsVsBuyers, worstDrop, type Segment } from "@/lib/funnel";
import { FUNNEL } from "@/lib/events";
import { fmt } from "@/lib/format";
import { SiteTabs } from "@/components/site/Bits";
import { InfoTip } from "@/components/ui/InfoTip";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const rate = (a: number, b: number) => (b ? a / b : 0);
const BOTS_ONLY = "On this page only known bots are left out (one-page scraper visits stay in), so it can read a little higher than the Summary.";


export default async function Funnel({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const by = (one(searchParams.by) as Segment) in SEGMENTS ? (one(searchParams.by) as Segment) : "device";
  const [[all], prevAll, seg, vb, daily, products, landing, search, fric] = await Promise.all([
    funnel(f.range), f.compareRange ? funnel(f.compareRange) : Promise.resolve([]), funnel(f.range, by),
    visitorsVsBuyers(f.range), dailyConversion(f.range), productFunnel(f.range), landingPages(f.range), searches(f.range), friction(f.range),
  ]);
  const prev = prevAll[0];
  if (!all || !all.steps[0]) {
    return (
      <Shell path="/funnel" sp={searchParams}>
        <h1 className="page">Funnel & drop-off</h1>
        <div className="card p-4 text-sm">No visits recorded for these dates. The funnel fills once the storefront and checkout pixels are installed (see Data health).</div>
      </Shell>
    );
  }
  const top = all.steps[0];
  const drop = worstDrop(all.steps);
  const cvr = rate(all.steps[9], top);
  const overallHop = HOPS.map(([a, b]) => rate(all.steps[b], all.steps[a]));
  const leaks = findLeaks({ all, seg, by, products, search, fric, landing, overallHop });

  return (
    <Shell path="/funnel" sp={searchParams}>
      <div className="flex items-baseline justify-between">
        <h1 className="page">Breakdown tables</h1>
        <span className="muted text-sm">Online store visits (bots removed) · {f.range.from} to {f.range.to}</span>
      </div>
      <SiteTabs f={f} active="/funnel" device="all" showDevice={false} />

      <section className="kpis grid-cols-2 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Visitors" v={fmt(vb.visitors, "int")} info="visitors" infoExtra={BOTS_ONLY} />
        <Stat label="Buyers" v={fmt(vb.buyers, "int")} info="buyers" infoExtra={BOTS_ONLY} />
        <Stat label="Visitor → buyer" v={fmt(rate(vb.buyers, vb.visitors), "pct")} info="visitorBuyerRate" />
        <Stat label="New visitors who bought" v={fmt(rate(vb.newBuyers, vb.newVisitors), "pct")} hint={`${fmt(vb.newVisitors, "int")} new visitors`} info="newVisitorsBought" />
        <Stat label="Sessions" v={fmt(vb.sessions, "int")} info="sessions" infoExtra={BOTS_ONLY} />
        <Stat label="Session conversion" v={fmt(cvr, "pct")} hint={prev?.steps[0] ? `was ${fmt(rate(prev.steps[9], prev.steps[0]), "pct")}` : undefined} info="sessionCvr" infoExtra={BOTS_ONLY} />
        <Stat label="Bounce rate" v={fmt(rate(vb.bounces, vb.sessions), "pct")} info="bounceRate" infoExtra={BOTS_ONLY} />
        <Stat label="Carts that never checked out" v={fmt(rate(vb.carters - vb.checkouters, vb.carters), "pct")} info="cartsAbandoned" />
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
              <div key={st.step} className="grid grid-cols-[13rem_1fr_5rem_13rem] items-center gap-3 text-sm">
                <span className={worst ? "font-semibold" : ""}>{st.label}</span>
                <div className="h-6 rounded bg-[var(--grid)]" title={`${fmt(v, "int")} sessions`}>
                  <div className="h-6 rounded" style={{ width: `${Math.max(0.5, rate(v, top) * 100)}%`, background: worst ? "var(--series-2)" : "var(--series-1)" }} />
                </div>
                <span className="text-right tabular-nums">{fmt(v, "int")}</span>
                <span className="muted text-right text-xs tabular-nums">
                  {i ? `${fmt(hop, "pct")} continue` : "100%"}
                  {p ? ` · was ${fmt(i ? rate(p, prev!.steps[i - 1]) : 1, "pct")}` : ""}
                </span>
              </div>
            );
          })}
        </div>
        <p className="muted mt-2 text-xs">Each bar is sessions that reached at least that step. Checkout steps come from the Shopify checkout pixel.</p>
      </section>

      {leaks.length > 0 && (
        <section className="card p-4">
          <h2 className="section mb-2">Biggest leaks found</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">{leaks.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <p className="muted mt-2 text-xs">Plain rules over the data below. The Insights page explains causes in more depth.</p>
        </section>
      )}

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="section mr-2">Funnel by<InfoTip term="funnelBy" /></h2>
          {(Object.keys(SEGMENTS) as Segment[]).map((s) => (
            <Link key={s} href={`/funnel${qs(f, { by: s })}`} className={`btn btn-sm ${s === by ? "!border-[var(--text-primary)] !bg-[var(--surface-2)] font-semibold" : "font-normal"}`}>{SEGMENTS[s]}</Link>
          ))}
        </div>
        <table className="data">
          <thead><tr><th>{SEGMENTS[by]}</th><th className="num">Sessions</th>{HOPS.map(([, , l]) => <th key={l} className="num">{l}</th>)}<th className="num">Conversion</th><th className="num">Revenue</th><th>Worst step</th></tr></thead>
          <tbody>
            {seg.map((r) => {
              const w = worstDrop(r.steps);
              return (
                <tr key={r.key}>
                  <td className="max-w-[18rem] truncate" title={r.key}>{by === "channel" ? <ChannelLink channel={r.key} keep={qs(f)} /> : r.key}</td>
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
        </table>
        <p className="muted mt-2 text-xs">Red = at least 25% worse than the store average for that step (with 30+ sessions).</p>
      </section>

      <section className="card p-4">
        <h2 className="section mb-2">Conversion rates by day<InfoTip label="Conversion rates by day" text="For each day: visits that added to cart, started checkout and purchased, each as a share of that day's visits. From our tracking, bots left out." /></h2>
        <TrendChart fmt="pct" data={daily} series={[{ key: "atcRate", label: "Added to cart", color: "var(--series-1)" }, { key: "checkoutRate", label: "Started checkout", color: "var(--series-2)" }, { key: "cvr", label: "Purchased", color: "var(--series-3)" }]} />
      </section>

      <div className="grid gap-6 2xl:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Products: viewed vs added vs bought<InfoTip term="productInterest" /></h2>
          <table className="data">
            <thead><tr><th>Product</th><th className="num">Viewed</th><th className="num">Add to cart rate</th><th className="num">View → purchase</th></tr></thead>
            <tbody>
              {products.map((p) => {
                const atc = rate(p.atc, p.views), avg = rate(products.reduce((s, x) => s + x.atc, 0), products.reduce((s, x) => s + x.views, 0));
                return (
                  <tr key={p.productId}>
                    <td className="max-w-[18rem] truncate" title={p.title}><Link className="rec-link" href={productHref({ productId: p.productId, title: p.title })}>{p.title}</Link></td>
                    <td className="num">{fmt(p.views, "int")}</td>
                    <td className={`num ${p.views >= 30 && atc < avg * 0.6 ? "font-semibold text-[var(--bad-text)]" : ""}`}>{fmt(atc, "pct")}</td>
                    <td className="num">{fmt(rate(p.purchases, p.views), "pct")}</td>
                  </tr>
                );
              })}
              {!products.length && <tr><td colSpan={4} className="muted">No product views recorded yet.</td></tr>}
            </tbody>
          </table>
        </section>

        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Landing pages<InfoTip term="landingPages" /></h2>
          <table className="data">
            <thead><tr><th>Page</th><th className="num">Sessions</th><th className="num">Bounce</th><th className="num">Add to cart</th><th className="num">Conversion</th><th className="num">Revenue</th></tr></thead>
            <tbody>
              {landing.map((l) => (
                <tr key={l.page}>
                  <td className="max-w-[16rem] truncate" title={l.page}>{l.page}</td>
                  <td className="num">{fmt(l.sessions, "int")}</td>
                  <td className="num">{fmt(rate(l.bounces, l.sessions), "pct")}</td>
                  <td className="num">{fmt(rate(l.atc, l.sessions), "pct")}</td>
                  <td className="num">{fmt(rate(l.purchases, l.sessions), "pct")}</td>
                  <td className="num">{fmt(l.revenue, "money")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Site search<InfoTip term="siteSearch" /></h2>
          <table className="data">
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
          </table>
        </section>

        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Friction: rage clicks, dead clicks, errors<InfoTip term="frictionTable" /></h2>
          <table className="data">
            <thead><tr><th>Signal</th><th>Where</th><th>What</th><th className="num">Sessions</th><th className="num">Those sessions bought</th></tr></thead>
            <tbody>
              {fric.map((x, i) => (
                <tr key={i}>
                  <td>{x.type === "rage_click" ? "Rage click" : x.type === "dead_click" ? "Dead click" : "JS error"}</td>
                  <td className="max-w-[10rem] truncate" title={x.path ?? ""}>{x.path}</td>
                  <td className="max-w-[16rem] truncate text-xs" title={`${x.what ?? ""} ${x.detail ?? ""}`}>{x.what}{x.detail ? ` · ${x.detail}` : ""}</td>
                  <td className="num">{fmt(x.sessions, "int")}</td>
                  <td className="num">{fmt(rate(x.purchases, x.sessions), "pct")}</td>
                </tr>
              ))}
              {!fric.length && <tr><td colSpan={5} className="muted">No friction signals recorded.</td></tr>}
            </tbody>
          </table>
          <p className="muted mt-2 text-xs">Store average conversion is {fmt(cvr, "pct")}; friction rows far below it are worth fixing first.</p>
        </section>
      </div>
    </Shell>
  );
}

