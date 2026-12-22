import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import { MoreRows } from "@/components/ui/MoreRows";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Empty, MiniBar, Note, SiteTabs } from "@/components/site/Bits";
import { KeyLine, PageSteps, ScrollDepth, halfwayPoint } from "@/components/site/PageCharts";
import { BackLink } from "@/components/back/BackLink";
import { ChartCard } from "@/components/charts/ChartCard";
import { ServerColumns } from "@/components/charts/ServerColumns";
import { LinkBars } from "@/components/site/LinkBars";
import { PageViews } from "@/components/site/PageViews";
import { PagePicker } from "@/components/site/PagePicker";
import { Panel } from "@/components/Panel";
import { InfoTip } from "@/components/ui/InfoTip";
import { channelLabel } from "@/lib/channels";
import { safeDecode } from "@/lib/clean";
import { getFilters, qs } from "@/lib/filters";
import { deviceOf, dur } from "@/lib/site/common";
import { normPath, pageDetail, pageHead, pageType, share, storeTemplates, typeOfPath, withDefaultNames, type Flow, type PageStats } from "@/lib/site/pages";
import { fmtRange } from "@/lib/days";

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
      <td className="num whitespace-nowrap">{s.scAvg == null ? "–" : `${Math.round(s.scAvg)}% down`}</td>
    </>
  );
}
function Heads({ first, exitShare = false }: { first: string; exitShare?: boolean }) {
  return (
    <thead>
      <tr>
        <th>{first}</th>
        <th className="num"><InfoTip term="pagesVisitors" />Visitors</th>
        <th className="num"><InfoTip term="pagesAtc" />Added to cart</th>
        <th className="num"><InfoTip term="pagesBought" />Bought</th>
        <th className="num"><InfoTip term="pagesExitRate" />Left after</th>
        {exitShare && <th className="num"><InfoTip term="pagesExitShare" />Share of all who left</th>}
        <th className="num"><InfoTip term="pagesTime" />Time</th>
        <th className="num"><InfoTip term="pagesScroll" />Scroll depth</th>
      </tr>
    </thead>
  );
}

export default async function PageInsights({ params, searchParams }: { params: { key: string }; searchParams: SP }) {
  const key = safeDecode(params.key);
  const tpl = await storeTemplates();
  const bareType = pageType(key);
  if (!bareType) notFound();
  const type = withDefaultNames(bareType, tpl);
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const rawPath = one(searchParams.path);
  const path = rawPath && rawPath.length < 500 && rawPath.startsWith("/") ? normPath(rawPath) : null;
  if (path && typeOfPath(path, tpl) !== key) notFound();
  const dev = device === "all" ? null : device;
  const [d, prev] = await Promise.all([pageDetail(f.range, device, key, path), f.compareRange ? pageHead(f.compareRange, device, key, path) : null]);
  const self = (over: Record<string, string | null>) => `/site/pages/${key}${qs(f, { dev, path, ...over })}`;
  const title = path ? d?.pathLabel ?? path : type.label;
  const back: [string, string] = ["Pages", `/site/pages${qs(f, { dev })}`];

  if (!d) {
    return (
      <Shell path="/site/pages" sp={searchParams}>
        <BackLink parent={back} here={title} />
        <PageTitle>{title}</PageTitle>
        <SiteTabs f={f} active={`/site/pages/${key}`} tab="/site/pages" device={device} keep={{ path }} />
        <PageViews f={f} active="details" device={device} details={{ type: key, path }} heat={path} />
        <Empty title="Nobody opened this page in these dates">Pick a wider date range or another device.</Empty>
      </Shell>
    );
  }

  const s = d.stats, nobuy = d.site.leftNoBuy;
  const rate = (a: number, b: number) => share(a, b);
  const isCheckout = key === "checkout" || key === "thanks";
  const heatPath = path ?? d.pages[0]?.topPath ?? null;
  const recLink = `/site/sessions${qs(f, { dev, seen: path ?? key })}`;
  const pageOpts = [{ value: self({ path: null }), label: `All ${type.label.toLowerCase()}`, hint: `${d.pages.length > 1 ? `${d.pages.length} pages · ` : ""}every page of this type` },
    ...d.pages.slice(0, 200).map((p) => ({ value: `/site/pages/${key}${qs(f, { dev, path: p.topPath })}`, label: p.label, hint: `${p.people.toLocaleString()} visitors · ${p.topPath}` }))];

  // Scroll: the share of measured visits that got at least this far down.
  const sc = d.scroll.all, half = halfwayPoint(sc.reached);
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
          <PageTitle>{title}</PageTitle>
          <div className="muted text-sm">
            {path ? <>One {type.one.toLowerCase()} · <span className="select-all">{path}</span></> : <>{type.what}{d.pages.length > 1 ? ` ${d.pages.length.toLocaleString()} different pages.` : ""}</>}
            {" "}· {fmtRange(f.range)}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(d.pages.length > 1 || path) && <PagePicker page={title} options={pageOpts} current={self({})} />}
          <Link className="btn" href={recLink}>Watch these visits</Link>
        </div>
      </div>
      <SiteTabs f={f} active={`/site/pages/${key}`} tab="/site/pages" device={device} keep={{ path }} />
      <PageViews f={f} active="details" device={device} details={{ type: key, path }} heat={isCheckout ? null : heatPath} />

      <div className="grid items-start gap-3 xl:grid-cols-[1.45fr_1fr]">
        <Panel title="What visitors did on this page" pad infoText="Each bar is the share of the visits that opened this page and then did that, on this page or later in the same visit. The change is against the comparison dates, in percentage points.">
          <PageSteps total={s.visits} prevTotal={prev?.visits} steps={[
            { label: "Opened the page", n: s.visits },
            ...(isCheckout ? [] : [
              { label: "Stayed 10 seconds or more", n: s.stayed, prev: prev?.stayed, info: "Had the page open in front of them for at least 10 seconds (time in a background tab doesn't count)." },
              { label: "Scrolled past half the page", n: s.half, prev: prev?.half, info: "Got at least halfway down the page." },
              { label: "Clicked something", n: s.clicked, prev: prev?.clicked, info: "Clicked or tapped anything on this page (a button, link, picture, option...)." },
              { label: "Added to cart on this page", n: s.atc, prev: prev?.atc, info: "Put something in the cart while on this page." },
            ]),
            { label: "Went on to checkout", n: s.toCheckout, prev: prev?.toCheckout, info: "Opened Shopify's checkout after this page in the same visit (or bought with an express button)." },
            { label: "Bought in this visit", n: s.bought, prev: prev?.bought, info: "The visit ended with an order." },
          ]} />
        </Panel>
        <Panel title="Key numbers" pad>
          <KeyLine value={s.people} fmt={(v) => Math.round(v).toLocaleString()} pts={false} prev={prev?.people} text="people opened this page" info="pagesVisitors" sub={`${s.visits.toLocaleString()} visits · ${s.views.toLocaleString()} page loads`} />
          <KeyLine value={rate(s.leftNoBuy, s.visits)} good="down" prev={prev ? rate(prev.leftNoBuy, prev.visits) : null} text="left the website right after this page, without buying" info="pagesExitRate"
            sub={`${s.leftNoBuy.toLocaleString()} visits · that's ${pct(rate(s.leftNoBuy, nobuy))} of everyone who left the site without buying`} />
          {!isCheckout && <KeyLine value={rate(s.atc, s.visits)} prev={prev ? rate(prev.atc, prev.visits) : null} text="added to cart on this page" info="pagesAtc" sub={`${s.atc.toLocaleString()} visits`} />}
          <KeyLine value={rate(s.entered, s.visits)} good="neutral" prev={prev ? rate(prev.entered, prev.visits) : null} text="came to the website on this page" info="pagesEntered" sub={`${s.entered.toLocaleString()} visits · ${pct(rate(s.bounced, s.entered))} of them left without opening another page`} />
          {!isCheckout && <KeyLine value={s.msMed} fmt={(v) => dur(v)} pts={false} prev={prev?.msMed ?? null} text="typical time on this page" info="pagesTime" sub={s.msAvg == null ? undefined : `half stay less, half stay longer · average ${dur(s.msAvg)}`} />}
        </Panel>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard title="Where they came from" info="The page each visit opened just before this one. “Came to the site on this page” means an ad, email, search or link brought them straight here. Click a row to open that page." summary={`${pct(share(entered, fromTotal))} came straight here`} top>
          <LinkBars ariaLabel="Where they came from" head="Page before" cols={["Visits", "Share"]} widths={["4rem", "3.5rem"]} items={flowItems(d.cameFrom, fromTotal)} />
        </ChartCard>
        <ChartCard title="Where they went next" info="The page each visit opened right after this one. “Left the site” means this was their last page (some of them had already bought). Click a row to open that page." summary={`${pct(share(leftSite, toTotal))} left the site`} top>
          <LinkBars ariaLabel="Where they went next" head="Page after" cols={["Visits", "Share"]} widths={["4rem", "3.5rem"]} items={flowItems(d.wentTo, toTotal)} />
        </ChartCard>
      </div>

      {!isCheckout && sc.total > 0 && (
        <Panel title="How far down the page people got" pad infoText="Each row is the share of visits that scrolled at least that far down this page (the deepest point they reached, as a share of the page's height). Where the bar drops sharply is where people stop reading."
          right={heatPath ? <Link className="hover:underline" href={`/site/heatmaps${qs(f, { page: heatPath, mode: "scroll", dev: device === "mobile" ? "mobile" : null })}`}>See it on the page →</Link> : undefined}>
          <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-[13.5px]">
            {half != null && <span>Half of visitors stop before <b>{half}%</b> of the page.</span>}
            <span>Only <b>{pct(sc.reached[9])}</b> get to the last tenth{sc.reached[10] ? <> and <b>{pct(sc.reached[10])}</b> to the very bottom</> : null}.</span>
            {s.scAvg != null && <span className="muted">On average they get {Math.round(s.scAvg)}% of the way down.</span>}
          </div>
          <ScrollDepth all={sc.reached} mobile={d.scroll.mobile.total ? d.scroll.mobile.reached : undefined} desktop={d.scroll.desktop.total ? d.scroll.desktop.reached : undefined} />
          <div className="muted mt-2 text-xs">{sc.total.toLocaleString()} measured visits{d.scroll.mobile.total ? ` · ${d.scroll.mobile.total.toLocaleString()} on phones` : ""}{d.scroll.desktop.total ? ` · ${d.scroll.desktop.total.toLocaleString()} on desktop` : ""}</div>
        </Panel>
      )}

      {!isCheckout && (
        <div className="grid gap-3 lg:grid-cols-2">
          <ChartCard title="How long they stayed" info="Time each visit had this page open in front of them (a page left in a background tab doesn't count), in bands." summary={s.msMed == null ? undefined : `Typical: ${dur(s.msMed)}`} foot={`${timeTotal.toLocaleString()} measured visits`}>
            <ServerColumns ariaLabel="Time on page" format="share" total={timeTotal} items={d.time.map((b) => ({ key: b.key, label: b.label, tick: b.label, value: b.n, tip: [`${b.n.toLocaleString()} visits`] }))} />
          </ChartCard>
          {d.days.length > 1 && (
            <ChartCard title="Visitors by day" info="People who opened this page each day (store time). Hover a day for its add-to-cart and exit rates." foot={`${d.days.length} days`}>
              <ServerColumns ariaLabel="Visitors by day" format="int" labels="max" ticks={d.days.length > 14 ? 7 : "all"} items={d.days.map((x) => ({ key: x.key, label: x.key, tick: x.key.slice(5), value: x.people, tip: [`${x.visits.toLocaleString()} visits`, `${pct(share(x.atc, x.visits))} added to cart here`, `${pct(share(x.leftNoBuy, x.visits))} left the site after it`] }))} />
            </ChartCard>
          )}
        </div>
      )}

      {!isCheckout && (
        <div className="grid items-start gap-3 xl:grid-cols-[1.6fr_1fr]">
          <Panel title="What they clicked" infoText="Every click on this page, grouped by what was clicked (the button or link text). Visits = how many different visits clicked it." right={<span>{pct(share(d.clickedViews, s.visits))} of visits clicked something here</span>}>
            {d.clicks.length ? (
              <MoreRows first={15}><DataTable>
                <thead><tr><th>Clicked</th><th className="num">Clicks</th><th className="num">Visits</th><th className="num">Of all visits</th></tr></thead>
                <tbody>
                  {d.clicks.map((c) => (
                    <tr key={`${c.el}|${c.text}`}>
                      <td className="max-w-[24rem] truncate" title={c.text || c.el}>{c.label}</td>
                      <td className="num">{c.clicks.toLocaleString()}</td>
                      <td className="num">{c.visits.toLocaleString()}</td>
                      <td className="num"><span className="inline-flex items-center gap-2"><MiniBar v={share(c.visits, topClickVisits)} w={44} />{pct(share(c.visits, topClickVisits))}</span></td>
                    </tr>
                  ))}
                </tbody>
              </DataTable></MoreRows>
            ) : <div className="panel-body muted text-sm">No clicks recorded on this page in these dates.</div>}
          </Panel>
          <Panel title="Frustration on this page" infoText="Rage clicks (clicking the same spot again and again) and dead clicks (clicking something that does nothing). Click a row to watch those visits." right={d.errors ? <Link href={`/site/friction${qs(f, { dev })}#errors`} className="hover:underline">{d.errors.toLocaleString()} script errors</Link> : undefined}>
            {d.problems.length ? (
              <DataTable>
                <thead><tr><th>What</th><th className="num">Visits</th></tr></thead>
                <tbody>
                  {d.problems.map((c) => (
                    <tr key={`${c.kind}|${c.el}|${c.text}`}>
                      <td className="max-w-[18rem]"><Link className="hover:underline" href={`/site/sessions${qs(f, { dev, type: c.kind, el: c.el || null, text: c.text, seen: path ?? key })}`}><span className="muted">{c.kind === "rage_click" ? "Rage clicked" : "Dead click on"}</span> {c.label}</Link></td>
                      <td className="num">{c.visits.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : <div className="panel-body muted text-sm">No rage or dead clicks on this page in these dates.</div>}
          </Panel>
        </div>
      )}

      {d.searches.length > 0 && (
        <Panel title="What they searched for" infoText="Searches typed into the store's search box. No results = the search showed nothing.">
          <MoreRows first={20}><DataTable>
            <thead><tr><th>Search</th><th className="num">Visits</th><th className="num">No results</th></tr></thead>
            <tbody>{d.searches.map((q) => <tr key={q.q}><td>{q.q}</td><td className="num">{q.n.toLocaleString()}</td><td className="num">{q.zero ? <span className="text-[var(--bad-text)]">{q.zero.toLocaleString()}</span> : "–"}</td></tr>)}</tbody>
          </DataTable></MoreRows>
        </Panel>
      )}

      {!path && d.pages.length > 1 && (
        <Panel title={`Each ${type.one.toLowerCase()} on its own`} infoText="The same numbers for every page of this type, most visited first. Click a page to see all of its details." right={<span>{d.pages.length.toLocaleString()} pages</span>}>
          <MoreRows first={60}><DataTable>
            <Heads first="Page" exitShare />
            <tbody>
              {d.pages.map((p) => (
                <tr key={p.topPath}>
                  <td className="min-w-[14rem] max-w-[22rem]"><Link className="font-medium hover:underline" href={`/site/pages/${key}${qs(f, { dev, path: p.topPath })}`}>{p.label}</Link><div className="muted truncate text-[11.5px]">{p.topPath}</div></td>
                  <Cells s={p} nobuy={nobuy} />
                </tr>
              ))}
            </tbody>
          </DataTable></MoreRows>
          {d.pages.length > 60 && <div className="panel-body muted text-xs">Showing the 60 most visited. Pick any page from the Page menu at the top.</div>}
        </Panel>
      )}

      <div className="grid items-start gap-3 xl:grid-cols-2">
        {d.devices.length > 0 && (
          <Panel title="Phone vs desktop" infoText="The same numbers, split by device. Page load is how long 75% of loads took to show the main content (Largest Contentful Paint).">
            <DataTable>
              <Heads first="Device" />
              <tbody>
                {d.devices.map((x) => {
                  const sp = d.speed.find((y) => y.devc === x.key);
                  return <tr key={x.key}><td>{DEV[x.key] ?? x.key}{sp?.lcp != null && <div className="muted text-[11.5px]">loads in {(sp.lcp / 1000).toFixed(1)}s</div>}</td><Cells s={x} /></tr>;
                })}
              </tbody>
            </DataTable>
          </Panel>
        )}
        <Panel title="By where visitors came from" infoText="The same numbers for each traffic source of the visit (the ad, email or search that started the visit).">
          <DataTable>
            <Heads first="Source" />
            <tbody>{d.sources.map((x) => <tr key={x.key}><td>{channelLabel(x.key)}</td><Cells s={x} /></tr>)}</tbody>
          </DataTable>
        </Panel>
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-2">
      {d.nextPages.length > 0 && (
        <Panel title="Most common next pages" infoText="The exact pages visitors opened right after this one. Click to open that page's details.">
          <DataTable>
            <thead><tr><th>Page</th><th className="num">Visits</th><th className="num">Share</th></tr></thead>
            <tbody>{d.nextPages.map((p) => <tr key={p.key}><td>{p.to ? <Link className="hover:underline" href={`/site/pages/${p.to.type}${qs(f, { dev, path: p.to.path })}`}>{p.label}</Link> : p.label}<div className="muted text-[11.5px]">{p.key}</div></td><td className="num">{p.visits.toLocaleString()}</td><td className="num">{pct(share(p.visits, toTotal))}</td></tr>)}</tbody>
          </DataTable>
        </Panel>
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
