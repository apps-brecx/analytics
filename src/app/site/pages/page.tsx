import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import { MoreRows } from "@/components/ui/MoreRows";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Empty, MiniBar, Note, SiteTabs } from "@/components/site/Bits";
import { ChartCard } from "@/components/charts/ChartCard";
import { LinkBars } from "@/components/site/LinkBars";
import { Delta } from "@/components/Card";
import { InfoTip } from "@/components/ui/InfoTip";
import { getFilters, qs } from "@/lib/filters";
import { deviceOf, dur } from "@/lib/site/common";
import { pagesList, share, storeTemplates, typeOfPath, type PageRow } from "@/lib/site/pages";
import { landingPages } from "@/lib/funnel";
import { fmt } from "@/lib/format";
import { PageViews } from "@/components/site/PageViews";
import type { TermKey } from "@/lib/glossary";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const pct = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;

type SortKey = "visits" | "atc" | "bought" | "exit" | "share" | "time" | "scroll" | "rage" | "dead";
const COLS: { key: SortKey; label: string; term: TermKey; good: "up" | "down" }[] = [
  { key: "visits", label: "Visitors", term: "pagesVisitors", good: "up" },
  { key: "atc", label: "Added to cart here", term: "pagesAtc", good: "up" },
  { key: "bought", label: "Bought in that visit", term: "pagesBought", good: "up" },
  { key: "exit", label: "Left the site after it", term: "pagesExitRate", good: "down" },
  { key: "share", label: "Share of everyone who left", term: "pagesExitShare", good: "down" },
  { key: "time", label: "Time on page", term: "pagesTime", good: "up" },
  { key: "scroll", label: "Scroll depth", term: "pagesScroll", good: "up" },
  { key: "rage", label: "Rage clicks", term: "pagesRage", good: "down" },
  { key: "dead", label: "Dead clicks", term: "pagesDead", good: "down" },
];

/** Columns that are amounts, not rates: their change is a percent, not points. */
const COUNTS = new Set<SortKey>(["time", "rage", "dead"]);

/** A row's value for a column (rates as 0-1), used for sorting and the comparison. */
function val(r: PageRow, k: SortKey, nobuy: number): number | null {
  switch (k) {
    case "visits": return r.people;
    case "atc": return share(r.atc, r.visits);
    case "bought": return share(r.bought, r.visits);
    case "exit": return share(r.leftNoBuy, r.visits);
    case "share": return share(r.leftNoBuy, nobuy);
    case "time": return r.msMed;
    case "scroll": return r.scAvg == null ? null : r.scAvg / 100;
    case "rage": return r.rage;
    case "dead": return r.dead;
  }
}

export default async function Pages({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const each = one(searchParams.view) === "each";
  const sortRaw = one(searchParams.sort) as SortKey | null;
  const sort: SortKey = sortRaw && COLS.some((c) => c.key === sortRaw) ? sortRaw : "visits";
  const q = (one(searchParams.q) ?? "").trim().toLowerCase().slice(0, 100);
  const [list, prev, landing] = await Promise.all([pagesList(f.range, device), f.compareRange ? pagesList(f.compareRange, device) : null, landingPages(f.range, device)]);
  const keep = { dev: device === "all" ? null : device, view: each ? "each" : null, sort: sort === "visits" ? null : sort, q: q || null };
  const link = (over: Record<string, string | null>) => `/site/pages${qs(f, { ...keep, ...over })}`;
  const detail = (r: PageRow) => `/site/pages/${r.key}${qs(f, { dev: keep.dev, path: each ? r.topPath : null })}`;

  const tpl = await storeTemplates();
  const top = list.paths.find((p) => p.key !== "checkout" && p.key !== "thanks") ?? null;
  const nobuy = list.site.leftNoBuy, prevNobuy = prev?.site.leftNoBuy ?? 0;
  const prevOf = (r: PageRow) => (each ? prev?.paths.find((p) => p.topPath === r.topPath) : prev?.types.find((p) => p.key === r.key)) ?? null;
  let rows = each ? list.paths : list.types;
  if (q) rows = rows.filter((r) => r.label.toLowerCase().includes(q) || (r.topPath ?? "").includes(q));
  rows = [...rows].sort((a, b) => (val(b, sort, nobuy) ?? -1) - (val(a, sort, nobuy) ?? -1));

  // The two charts on top: where the site loses people, and where they add to cart (biggest first).
  const leaks = [...list.types].filter((t) => t.leftNoBuy > 0).sort((a, b) => b.leftNoBuy - a.leftNoBuy).slice(0, 8);
  const carts = [...list.types].filter((t) => t.atc > 0).sort((a, b) => b.atc - a.atc).slice(0, 8);

  return (
    <Shell path="/site/pages" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Pages</PageTitle>
        <span className="muted text-sm">What visitors do on every kind of page · {fmtRange(f.range)}</span>
      </div>
      <SiteTabs f={f} active="/site/pages" device={device} keep={{ view: keep.view, sort: keep.sort, q: keep.q }} />
      <PageViews f={f} active="all" device={device} details={top && { type: top.key, path: top.topPath }} heat={top?.topPath ?? null} />
      {!list.types.length ? <Empty title="No page views recorded for these dates">Pick a wider date range. Tracking started when the store script was installed on Dec 9, 2026.</Empty> : (
        <>
          <div className="grid items-start gap-3 lg:grid-cols-2">
            <ChartCard title="Where people leave the website" info="Of all the visits that left the website without buying, the share that left from each kind of page. Fixing the top rows keeps the most people. Click a row for that page's details." summary={`${nobuy.toLocaleString()} visits left without buying`} top>
              <LinkBars ariaLabel="Where people leave" head="Last page before leaving" cols={["Left here", "Of all who left", "Of its visitors"]} widths={["4.5rem", "6rem", "6rem"]}
                items={leaks.map((r) => ({ key: r.key, label: r.label, value: r.leftNoBuy, href: detail(r), tip: [`${r.leftNoBuy.toLocaleString()} visits left from here`], cells: [r.leftNoBuy.toLocaleString(), pct(share(r.leftNoBuy, nobuy)), pct(share(r.leftNoBuy, r.visits))] }))} />
            </ChartCard>
            <ChartCard title="Where people add to cart" info="Visits that put something in the cart while on each kind of page, and the share of that page's visits that did. Click a row for that page's details." summary={`${list.types.reduce((a, r) => a + r.atc, 0).toLocaleString()} adds`} top>
              <LinkBars ariaLabel="Where people add to cart" head="Page" cols={["Added here", "Of its visitors"]} widths={["5rem", "6rem"]}
                items={carts.map((r) => ({ key: r.key, label: r.label, value: r.atc, href: detail(r), tip: [`${r.atc.toLocaleString()} visits added to cart here`], cells: [r.atc.toLocaleString(), pct(share(r.atc, r.visits))] }))} />
            </ChartCard>
          </div>

          <section className="card flush min-w-0">
            <div className="panel-head flex-wrap gap-2">
              <div className="seg" role="group" aria-label="Show">
                <Link prefetch={false} href={link({ view: null, q: null })} className={!each ? "on" : ""} aria-current={!each ? "true" : undefined}>By page type</Link>
                <Link prefetch={false} href={link({ view: "each" })} className={each ? "on" : ""} aria-current={each ? "true" : undefined}>Every page</Link>
              </div>
              <form action="/site/pages" className="flex items-center gap-2" role="search">
                {Object.entries(Object.fromEntries(new URLSearchParams(qs(f, { ...keep, q: null }).slice(1)))).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                <input name="q" defaultValue={q} placeholder={each ? "Find a page (name or address)" : "Find a page type"} className="input h-8 w-56 text-[13px]" aria-label="Find a page" />
              </form>
            </div>
            <div className="overflow-x-auto">
              <MoreRows><DataTable>
                <thead>
                  <tr>
                    <th>{each ? "Page" : "Page type"}</th>
                    {COLS.map((c) => (
                      <th key={c.key} className="num whitespace-nowrap">
                        <Link prefetch={false} href={link({ sort: c.key === "visits" ? null : c.key })} className={sort === c.key ? "font-semibold text-[var(--text-primary)] underline" : "hover:underline"} title={`Sort by ${c.label.toLowerCase()}`}>{c.label}</Link>
                        <InfoTip term={c.term} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const p = prevOf(r);
                    const cell = (k: SortKey) => {
                      const v = val(r, k, nobuy);
                      const was = p ? val(p, k, prevNobuy) : null;
                      const shown = v == null ? "–" : k === "visits" ? r.people.toLocaleString() : k === "rage" || k === "dead" ? (v ? v.toLocaleString() : "–") : k === "time" ? dur(v) : k === "scroll" ? `${pct(v)} down` : pct(v);
                      return (
                        <td key={k} className="num whitespace-nowrap">
                          {k === "share" && v != null ? <span className="inline-flex items-center gap-2"><MiniBar v={Math.min(1, v * 3)} color="var(--series-2)" w={44} />{shown}</span> : shown}
                          {k === "visits" && <div className="muted text-[11.5px]">{r.visits.toLocaleString()} visits</div>}
                          {f.compareRange && v != null && was != null && k !== "visits" && (v !== 0 || was !== 0) && <div className="text-[11.5px]"><Delta value={v} prev={was} pts={!COUNTS.has(k)} good={COLS.find((c) => c.key === k)!.good} /></div>}
                          {f.compareRange && k === "visits" && p && <div className="text-[11.5px]"><Delta value={r.people} prev={p.people} /></div>}
                        </td>
                      );
                    };
                    return (
                      <tr key={each ? r.topPath : r.key}>
                        <td className="min-w-[14rem] max-w-[22rem]">
                          <Link href={detail(r)} className="font-medium hover:underline">{r.label}</Link>
                          <div className="muted truncate text-[11.5px]">{each ? r.topPath : r.pages > 1 ? `${r.pages.toLocaleString()} different pages` : r.topPath}</div>
                        </td>
                        {COLS.map((c) => cell(c.key))}
                      </tr>
                    );
                  })}
                  {!rows.length && <tr><td colSpan={COLS.length + 1} className="muted py-6 text-center">No pages match “{q}”.</td></tr>}
                </tbody>
              </DataTable></MoreRows>
            </div>
          </section>
          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Landing pages<InfoTip term="landingPages" /></h2>
            <DataTable>
              <thead><tr><th>First page of the visit</th><th className="num">Visits</th><th className="num">Left after one page</th><th className="num">Added to cart</th><th className="num">Visits that bought</th><th className="num">Sales</th></tr></thead>
              <tbody>
                {landing.map((l) => (
                  <tr key={l.page}>
                    <td className="max-w-[22rem] truncate" title={l.page}><Link className="rec-link" href={`/site/pages/${typeOfPath(l.page, tpl)}${qs(f, { dev: keep.dev, path: l.page })}`}>{l.page}</Link></td>
                    <td className="num">{l.sessions.toLocaleString()}</td>
                    <td className="num">{pct(share(l.bounces, l.sessions))}</td>
                    <td className="num">{pct(share(l.atc, l.sessions))}</td>
                    <td className="num">{pct(share(l.purchases, l.sessions))}</td>
                    <td className="num">{fmt(l.revenue, "money")}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </section>
          <Note>
            Product and collection pages are grouped by the Shopify template they use, so pages that share one layout count as one page. Open a page type to see each of its pages on its own.
            Checkout and Order confirmation come from Shopify&apos;s checkout; time and scroll can&apos;t be measured there.
          </Note>
        </>
      )}
    </Shell>
  );
}
