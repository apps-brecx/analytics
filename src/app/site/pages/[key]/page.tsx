import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Empty, MiniBar, Note, SiteTabs, Tile } from "@/components/site/Bits";
import { BackLink } from "@/components/back/BackLink";
import { ChartCard } from "@/components/charts/ChartCard";
import { ServerColumns } from "@/components/charts/ServerColumns";
import { LinkBars } from "@/components/site/LinkBars";
import { PagePicker } from "@/components/site/PagePicker";
import { Panel } from "@/components/Panel";
import { vs } from "@/components/Card";
import { InfoTip } from "@/components/ui/InfoTip";
import { channelLabel } from "@/lib/channels";
import { safeDecode } from "@/lib/clean";
import { getFilters, qs } from "@/lib/filters";
import { deviceOf, dur } from "@/lib/site/common";
import { normPath, pageDetail, pageHead, pageType, share, typeOfPath, type Flow, type PageStats } from "@/lib/site/pages";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const pct = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;
const DEV: Record<string, string> = { mobile: "Phone and tablet", desktop: "Desktop" };

/** The numbers every breakdown table shows for its rows. */
function Cells({ s, nobuy }: { s: PageStats; nobuy?: number }) {
  return (
    <>
      <td className="num">{s.people.toLocaleString()}<div className="muted whitespace-nowrap text-[11.5px]">{s.visits.toLocaleString()} visits</div></td>
      <td className="num">{pct(share(s.atc, s.visits))}</td>
      <td className="num">{pct(share(s.bought, s.visits))}</td>
      <td className="num">{pct(share(s.leftNoBuy, s.visits))}</td>
      {nobuy != null && <td className="num">{pct(share(s.leftNoBuy, nobuy))}</td>}
      <td className="num">{s.msMed == null ? "–" : dur(s.msMed)}</td>
      <td className="num">{s.scAvg == null ? "–" : `${Math.round(s.scAvg)}%`}</td>
    </>
  );
}
function Heads({ first, exitShare = false }: { first: string; exitShare?: boolean }) {
  return (
    <thead>
      <tr>
        <th>{first}</th>
        <th className="num">Visitors<InfoTip term="pagesVisitors" /></th>
        <th className="num">Added to cart<InfoTip term="pagesAtc" /></th>
        <th className="num">Bought<InfoTip term="pagesBought" /></th>
        <th className="num">Left after<InfoTip term="pagesExitRate" /></th>
        {exitShare && <th className="num">Share of all who left<InfoTip term="pagesExitShare" /></th>}
        <th className="num">Time<InfoTip term="pagesTime" /></th>
        <th className="num">Scrolled<InfoTip term="pagesScroll" /></th>
      </tr>
    </thead>
  );
}

export default async function PageInsights({ params, searchParams }: { params: { key: string }; searchParams: SP }) {
  const key = safeDecode(params.key);
  const type = pageType(key);
  if (!type) notFound();
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const rawPath = one(searchParams.path);
  const path = rawPath && rawPath.length < 500 && rawPath.startsWith("/") ? normPath(rawPath) : null;
  if (path && typeOfPath(path) !== key) notFound();
  const dev = device === "all" ? null : device;
  const [d, prev] = await Promise.all([pageDetail(f.range, device, key, path), f.compareRange ? pageHead(f.compareRange, device, key, path) : null]);
  const self = (over: Record<string, string | null>) => `/site/pages/${key}${qs(f, { dev, path, ...over })}`;
  const title = path ? d?.pathLabel ?? path : type.label;
  const back: [string, string] = ["Pages", `/site/pages${qs(f, { dev })}`];

  if (!d) {
    return (
      <Shell path="/site/pages" sp={searchParams}>
        <BackLink parent={back} here={title} />
        <h1 className="page">{title}</h1>
        <SiteTabs f={f} active="/site/pages" device={device} keep={{ path }} />
        <Empty title="Nobody opened this page in these dates">Pick a wider date range or another device.</Empty>
      </Shell>
    );
  }

  const s = d.stats, nobuy = d.site.leftNoBuy;
  const rate = (a: number, b: number) => share(a, b);
  const was = (fn: (p: PageStats) => number | null) => (prev ? fn(prev) : null);
  const isCheckout = key === "checkout" || key === "thanks";
  const heatPath = path ?? d.pages[0]?.topPath ?? null;
  const recLink = `/site/sessions${qs(f, { dev, seen: path ?? key })}`;
  const pageOpts = [{ value: self({ path: null }), label: `All ${type.label.toLowerCase()}`, hint: `${d.pages.length > 1 ? `${d.pages.length} pages · ` : ""}every page of this type` },
    ...d.pages.slice(0, 200).map((p) => ({ value: `/site/pages/${key}${qs(f, { dev, path: p.topPath })}`, label: p.label, hint: `${p.people.toLocaleString()} visitors · ${p.topPath}` }))];

  // Scroll: the share of measured visits that got at least this far down.
  const scTotal = d.scroll.reduce((a, b) => a + b.n, 0);
  const reached = d.scroll.map((b, i) => ({ key: b.key, label: i === 0 ? "Saw the top" : `Reached ${b.label.toLowerCase()}`, tick: ["Top", "¼", "½", "¾", "Bottom"][i], value: d.scroll.slice(i).reduce((a, x) => a + x.n, 0) }));
  const timeTotal = d.time.reduce((a, b) => a + b.n, 0);
  const flowItems = (list: Flow[], total: number) => list.slice(0, 9).map((fl) => ({
    key: fl.key, label: fl.label, value: fl.visits, href: fl.to ? `/site/pages/${fl.to.type}${qs(f, { dev, path: fl.to.path })}` : null,
    cells: [fl.visits.toLocaleString(), pct(share(fl.visits, total))], tip: [`${fl.visits.toLocaleString()} visits`],
  }));
  const fromTotal = d.cameFrom.reduce((a, b) => a + b.visits, 0), toTotal = d.wentTo.reduce((a, b) => a + b.visits, 0);
  const leftSite = d.wentTo.find((x) => x.kind === "left")?.visits ?? 0;
  const entered = d.cameFrom.find((x) => x.kind === "entered")?.visits ?? 0;
  const topClickVisits = Math.max(1, s.visits);

  return (
    <Shell path="/site/pages" sp={searchParams}>
      <BackLink parent={back} here={title} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page">{title}</h1>
          <div className="muted text-sm">
            {path ? <>One {type.one.toLowerCase()} · <span className="select-all">{path}</span></> : <>{type.what}{d.pages.length > 1 ? ` ${d.pages.length.toLocaleString()} different pages.` : ""}</>}
            {" "}· {f.range.from} to {f.range.to}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(d.pages.length > 1 || path) && <PagePicker page={title} options={pageOpts} current={self({})} />}
          <Link className="btn" href={recLink}>Watch these visits</Link>
          {heatPath && !isCheckout && <Link className="btn" href={`/site/heatmaps${qs(f, { page: heatPath, dev: device === "mobile" ? "mobile" : null })}`}>Heat map</Link>}
        </div>
      </div>
      <SiteTabs f={f} active="/site/pages" device={device} keep={{ path }} />

      <section className="kpis grid-cols-2 lg:grid-cols-4">
        <Tile label="Visitors" info="pagesVisitors" value={s.people.toLocaleString()} sub={`${s.visits.toLocaleString()} visits · ${s.views.toLocaleString()} page views`} series={d.days.map((x) => x.people)} href={recLink} vs={vs(s.people, was((p) => p.people), "int")} />
        <Tile label="Added to cart here" info="pagesAtc" value={pct(rate(s.atc, s.visits))} sub={`${s.atc.toLocaleString()} visits added to cart on this page`} series={d.days.map((x) => rate(x.atc, x.visits))} vs={vs(rate(s.atc, s.visits), was((p) => rate(p.atc, p.visits)), pct, { pts: true })} />
        <Tile label="Bought in that visit" info="pagesBought" value={pct(rate(s.bought, s.visits))} sub={`${s.bought.toLocaleString()} visits placed an order`} series={d.days.map((x) => rate(x.bought, x.visits))} vs={vs(rate(s.bought, s.visits), was((p) => rate(p.bought, p.visits)), pct, { pts: true })} />
        <Tile label="Came to the site here" info="pagesEntered" value={pct(rate(s.entered, s.visits))} sub={`${s.entered.toLocaleString()} visits started here · ${pct(rate(s.bounced, s.entered))} of them left without opening another page`} vs={vs(rate(s.entered, s.visits), was((p) => rate(p.entered, p.visits)), pct, { pts: true, good: "neutral" })} />
        <Tile label="Left the site after this page" info="pagesExitRate" value={pct(rate(s.leftNoBuy, s.visits))} sub={`${s.leftNoBuy.toLocaleString()} of this page's visits left without buying`} status={null} series={d.days.map((x) => rate(x.leftNoBuy, x.visits))} href={`/site/sessions${qs(f, { dev, seen: path ?? key, show: "nobuy" })}`} vs={vs(rate(s.leftNoBuy, s.visits), was((p) => rate(p.leftNoBuy, p.visits)), pct, { pts: true, good: "down" })} />
        <Tile label="Share of everyone who left" info="pagesExitShare" value={pct(rate(s.leftNoBuy, nobuy))} sub={`of the ${nobuy.toLocaleString()} visits that left the website without buying`} vs={vs(rate(s.leftNoBuy, nobuy), prev ? rate(prev.leftNoBuy, prev.siteNoBuy) : null, pct, { pts: true, good: "down" })} />
        <Tile label="Time on page" info="pagesTime" value={s.msMed == null ? "–" : dur(s.msMed)} sub={s.msAvg == null ? "not measured on this page" : `typical visit · average ${dur(s.msAvg)}`} series={d.days.map((x) => x.msMed ?? 0)} vs={vs(s.msMed, was((p) => p.msMed), (v) => dur(v))} />
        <Tile label="Scrolled" info="pagesScroll" value={s.scAvg == null ? "–" : `${Math.round(s.scAvg)}%`} sub={s.scN ? `of the page, on average · ${pct(rate(s.sc90, s.scN))} reached the bottom` : "not measured on this page"} vs={vs(s.scAvg == null ? null : s.scAvg / 100, was((p) => (p.scAvg == null ? null : p.scAvg / 100)), pct, { pts: true })} />
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard title="Where they came from" info="The page each visit opened just before this one. “Came to the site on this page” means an ad, email, search or link brought them straight here. Click a row to open that page." summary={`${pct(share(entered, fromTotal))} came straight here`} top>
          <LinkBars ariaLabel="Where they came from" head="Page before" cols={["Visits", "Share"]} widths={["4rem", "3.5rem"]} items={flowItems(d.cameFrom, fromTotal)} />
        </ChartCard>
        <ChartCard title="Where they went next" info="The page each visit opened right after this one. “Left the site” means this was their last page (some of them had already bought). Click a row to open that page." summary={`${pct(share(leftSite, toTotal))} left the site`} top>
          <LinkBars ariaLabel="Where they went next" head="Page after" cols={["Visits", "Share"]} widths={["4rem", "3.5rem"]} items={flowItems(d.wentTo, toTotal)} />
        </ChartCard>
      </div>

      {!isCheckout && (
        <div className="grid gap-3 lg:grid-cols-2">
          <ChartCard title="How long they stayed" info="Time each visit had this page open in front of them (a page left in a background tab doesn't count), in bands." summary={s.msMed == null ? undefined : `Typical: ${dur(s.msMed)}`} foot={`${timeTotal.toLocaleString()} measured visits`}>
            <ServerColumns ariaLabel="Time on page" format="share" total={timeTotal} items={d.time.map((b) => ({ key: b.key, label: b.label, tick: b.label, value: b.n, tip: [`${b.n.toLocaleString()} visits`] }))} />
          </ChartCard>
          <ChartCard title="How far down they scrolled" info="The share of measured visits that got at least this far down the page. The drop between two columns is where people stop scrolling." summary={scTotal ? `${pct(share(reached[4].value, scTotal))} reached the bottom` : undefined} foot={`${scTotal.toLocaleString()} measured visits`}>
            <ServerColumns ariaLabel="Scroll depth" format="share" total={scTotal} items={reached.map((b) => ({ key: b.key, label: b.label, tick: b.tick, value: b.value, tip: [`${b.value.toLocaleString()} visits`] }))} />
          </ChartCard>
        </div>
      )}

      {!isCheckout && (
        <div className="grid items-start gap-3 xl:grid-cols-[1.6fr_1fr]">
          <Panel title="What they clicked" infoText="Every click on this page, grouped by what was clicked (the button or link text). Visits = how many different visits clicked it." right={<span>{pct(share(d.clickedViews, s.visits))} of visits clicked something here</span>}>
            {d.clicks.length ? (
              <table className="data">
                <thead><tr><th>Clicked</th><th className="num">Clicks</th><th className="num">Visits</th><th className="num">Of all visits</th></tr></thead>
                <tbody>
                  {d.clicks.slice(0, 15).map((c) => (
                    <tr key={`${c.el}|${c.text}`}>
                      <td className="max-w-[24rem] truncate" title={c.text || c.el}>{c.label}</td>
                      <td className="num">{c.clicks.toLocaleString()}</td>
                      <td className="num">{c.visits.toLocaleString()}</td>
                      <td className="num"><span className="inline-flex items-center gap-2"><MiniBar v={share(c.visits, topClickVisits)} w={44} />{pct(share(c.visits, topClickVisits))}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="panel-body muted text-sm">No clicks recorded on this page in these dates.</div>}
          </Panel>
          <Panel title="Frustration on this page" infoText="Rage clicks (clicking the same spot again and again) and dead clicks (clicking something that does nothing). Click a row to watch those visits." right={d.errors ? <Link href={`/site/friction${qs(f, { dev })}#errors`} className="hover:underline">{d.errors.toLocaleString()} script errors</Link> : undefined}>
            {d.problems.length ? (
              <table className="data">
                <thead><tr><th>What</th><th className="num">Visits</th></tr></thead>
                <tbody>
                  {d.problems.map((c) => (
                    <tr key={`${c.kind}|${c.el}|${c.text}`}>
                      <td className="max-w-[18rem]"><Link className="hover:underline" href={`/site/sessions${qs(f, { dev, type: c.kind, el: c.el || null, text: c.text, seen: path ?? key })}`}><span className="muted">{c.kind === "rage_click" ? "Rage clicked" : "Dead click on"}</span> {c.label}</Link></td>
                      <td className="num">{c.visits.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="panel-body muted text-sm">No rage or dead clicks on this page in these dates.</div>}
          </Panel>
        </div>
      )}

      {d.searches.length > 0 && (
        <Panel title="What they searched for" infoText="Searches typed into the store's search box. No results = the search showed nothing.">
          <table className="data">
            <thead><tr><th>Search</th><th className="num">Visits</th><th className="num">No results</th></tr></thead>
            <tbody>{d.searches.slice(0, 20).map((q) => <tr key={q.q}><td>{q.q}</td><td className="num">{q.n.toLocaleString()}</td><td className="num">{q.zero ? <span className="text-[var(--bad-text)]">{q.zero.toLocaleString()}</span> : "–"}</td></tr>)}</tbody>
          </table>
        </Panel>
      )}

      {!path && d.pages.length > 1 && (
        <Panel title={`Each ${type.one.toLowerCase()} on its own`} infoText="The same numbers for every page of this type, most visited first. Click a page to see all of its details." right={<span>{d.pages.length.toLocaleString()} pages</span>}>
          <table className="data">
            <Heads first="Page" exitShare />
            <tbody>
              {d.pages.slice(0, 60).map((p) => (
                <tr key={p.topPath}>
                  <td className="min-w-[14rem] max-w-[22rem]"><Link className="font-medium hover:underline" href={`/site/pages/${key}${qs(f, { dev, path: p.topPath })}`}>{p.label}</Link><div className="muted truncate text-[11.5px]">{p.topPath}</div></td>
                  <Cells s={p} nobuy={nobuy} />
                </tr>
              ))}
            </tbody>
          </table>
          {d.pages.length > 60 && <div className="panel-body muted text-xs">Showing the 60 most visited. Pick any page from the Page menu at the top.</div>}
        </Panel>
      )}

      <div className="grid items-start gap-3 xl:grid-cols-2">
        {d.devices.length > 0 && (
          <Panel title="Phone vs desktop" infoText="The same numbers, split by device. Page load is how long 75% of loads took to show the main content (Largest Contentful Paint).">
            <table className="data">
              <Heads first="Device" />
              <tbody>
                {d.devices.map((x) => {
                  const sp = d.speed.find((y) => y.devc === x.key);
                  return <tr key={x.key}><td>{DEV[x.key] ?? x.key}{sp?.lcp != null && <div className="muted text-[11.5px]">loads in {(sp.lcp / 1000).toFixed(1)}s</div>}</td><Cells s={x} /></tr>;
                })}
              </tbody>
            </table>
          </Panel>
        )}
        <Panel title="By where visitors came from" infoText="The same numbers for each traffic source of the visit (the ad, email or search that started the visit).">
          <table className="data">
            <Heads first="Source" />
            <tbody>{d.sources.map((x) => <tr key={x.key}><td>{channelLabel(x.key)}</td><Cells s={x} /></tr>)}</tbody>
          </table>
        </Panel>
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-2">
      {d.nextPages.length > 0 && (
        <Panel title="Most common next pages" infoText="The exact pages visitors opened right after this one. Click to open that page's details.">
          <table className="data">
            <thead><tr><th>Page</th><th className="num">Visits</th><th className="num">Share</th></tr></thead>
            <tbody>{d.nextPages.map((p) => <tr key={p.key}><td>{p.to ? <Link className="hover:underline" href={`/site/pages/${p.to.type}${qs(f, { dev, path: p.to.path })}`}>{p.label}</Link> : p.label}<div className="muted text-[11.5px]">{p.key}</div></td><td className="num">{p.visits.toLocaleString()}</td><td className="num">{pct(share(p.visits, toTotal))}</td></tr>)}</tbody>
          </table>
        </Panel>
      )}

      {d.days.length > 1 && (
        <ChartCard title="Visitors by day" info="People who opened this page each day (store time). Hover a day for its add-to-cart and exit rates." foot={`${d.days.length} days`}>
          <ServerColumns ariaLabel="Visitors by day" format="int" labels="max" ticks={d.days.length > 14 ? 7 : "all"} items={d.days.map((x) => ({ key: x.key, label: x.key, tick: x.key.slice(5), value: x.people, tip: [`${x.visits.toLocaleString()} visits`, `${pct(share(x.atc, x.visits))} added to cart here`, `${pct(share(x.leftNoBuy, x.visits))} left the site after it`] }))} />
        </ChartCard>
      )}
      </div>

      <Note>
        {isCheckout
          ? "Checkout pages come from Shopify's checkout pixel. Shopify doesn't let us measure time, scrolling or clicks there."
          : "Numbers are for real people only (bots and the team's own visits are left out). Time and scroll come from the moment each visitor left or hid the page; a visit that closed the browser instantly may not report them."}
      </Note>
    </Shell>
  );
}
