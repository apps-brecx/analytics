import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Empty, MiniBar, Note, SiteTabs, Tile } from "@/components/site/Bits";
import { Delta, vs } from "@/components/Card";
import { InfoTip } from "@/components/ui/InfoTip";
import { getFilters, qs } from "@/lib/filters";
import { deviceOf, dur } from "@/lib/site/common";
import { pagesList, share, type PageRow } from "@/lib/site/pages";
import type { TermKey } from "@/lib/glossary";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const pct = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;

type SortKey = "visits" | "atc" | "bought" | "exit" | "share" | "time" | "scroll";
const COLS: { key: SortKey; label: string; term: TermKey; good: "up" | "down" }[] = [
  { key: "visits", label: "Visitors", term: "pagesVisitors", good: "up" },
  { key: "atc", label: "Added to cart here", term: "pagesAtc", good: "up" },
  { key: "bought", label: "Bought in that visit", term: "pagesBought", good: "up" },
  { key: "exit", label: "Left the site after it", term: "pagesExitRate", good: "down" },
  { key: "share", label: "Share of everyone who left", term: "pagesExitShare", good: "down" },
  { key: "time", label: "Time on page", term: "pagesTime", good: "up" },
  { key: "scroll", label: "Scrolled", term: "pagesScroll", good: "up" },
];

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
  }
}

export default async function Pages({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const each = one(searchParams.view) === "each";
  const sortRaw = one(searchParams.sort) as SortKey | null;
  const sort: SortKey = sortRaw && COLS.some((c) => c.key === sortRaw) ? sortRaw : "visits";
  const q = (one(searchParams.q) ?? "").trim().toLowerCase().slice(0, 100);
  const [list, prev] = await Promise.all([pagesList(f.range, device), f.compareRange ? pagesList(f.compareRange, device) : null]);
  const keep = { dev: device === "all" ? null : device, view: each ? "each" : null, sort: sort === "visits" ? null : sort, q: q || null };
  const link = (over: Record<string, string | null>) => `/site/pages${qs(f, { ...keep, ...over })}`;
  const detail = (r: PageRow) => `/site/pages/${r.key}${qs(f, { dev: keep.dev, path: each ? r.topPath : null })}`;

  const nobuy = list.site.leftNoBuy, prevNobuy = prev?.site.leftNoBuy ?? 0;
  const prevOf = (r: PageRow) => (each ? prev?.paths.find((p) => p.topPath === r.topPath) : prev?.types.find((p) => p.key === r.key)) ?? null;
  let rows = each ? list.paths : list.types;
  if (q) rows = rows.filter((r) => r.label.toLowerCase().includes(q) || (r.topPath ?? "").includes(q));
  rows = [...rows].sort((a, b) => (val(b, sort, nobuy) ?? -1) - (val(a, sort, nobuy) ?? -1));
  if (each) rows = rows.slice(0, 200);

  // Callouts across the page types (ignoring tiny ones, so one visit with 100% doesn't win).
  const big = list.types.filter((t) => t.visits >= Math.max(20, list.site.visits * 0.01) && t.key !== "thanks" && t.key !== "checkout");
  const top = (k: SortKey, dir = 1) => [...big].sort((a, b) => dir * ((val(b, k, nobuy) ?? -1) - (val(a, k, nobuy) ?? -1)))[0];
  const most = top("visits"), leak = top("share"), cart = top("atc"), sticky = top("time");
  const pv = (r: PageRow | undefined) => (r ? prev?.types.find((p) => p.key === r.key) ?? null : null);

  return (
    <Shell path="/site/pages" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Pages</h1>
        <span className="muted text-sm">What visitors do on every kind of page · {f.range.from} to {f.range.to}</span>
      </div>
      <SiteTabs f={f} active="/site/pages" device={device} keep={{ view: keep.view, sort: keep.sort, q: keep.q }} />
      {!list.types.length ? <Empty title="No page views recorded for these dates">Pick a wider date range. Tracking started when the store script was installed on Dec 9, 2026.</Empty> : (
        <>
          <section className="kpis grid-cols-2 lg:grid-cols-4">
            {most && <Tile label="Most visited" infoText="The page type the most people opened in these dates." value={most.label} sub={`${most.people.toLocaleString()} visitors · ${pct(share(most.people, list.site.people))} of everyone`} href={detail(most)} vs={vs(most.people, pv(most)?.people, "int")} />}
            {leak && <Tile label="Where most people leave" info="pagesExitShare" value={leak.label} sub={`${pct(share(leak.leftNoBuy, nobuy))} of everyone who left without buying`} href={detail(leak)} vs={vs(share(leak.leftNoBuy, nobuy), pv(leak) ? share(pv(leak)!.leftNoBuy, prevNobuy) : null, pct, { pts: true, good: "down" })} />}
            {cart && <Tile label="Best for adding to cart" info="pagesAtc" value={cart.label} sub={`${pct(share(cart.atc, cart.visits))} of its visits added to cart there`} href={detail(cart)} vs={vs(share(cart.atc, cart.visits), pv(cart) ? share(pv(cart)!.atc, pv(cart)!.visits) : null, pct, { pts: true })} />}
            {sticky && <Tile label="Longest time on page" info="pagesTime" value={sticky.label} sub={`typically ${dur(sticky.msMed ?? 0)} on the page`} href={detail(sticky)} vs={vs(sticky.msMed, pv(sticky)?.msMed, (v) => dur(v))} />}
          </section>

          <section className="card flush min-w-0">
            <div className="panel-head flex-wrap gap-2">
              <div className="seg" role="group" aria-label="Show">
                <Link href={link({ view: null, q: null })} className={!each ? "on" : ""} aria-current={!each ? "true" : undefined}>By page type</Link>
                <Link href={link({ view: "each" })} className={each ? "on" : ""} aria-current={each ? "true" : undefined}>Every page</Link>
              </div>
              <form action="/site/pages" className="flex items-center gap-2" role="search">
                {Object.entries(Object.fromEntries(new URLSearchParams(qs(f, { ...keep, q: null }).slice(1)))).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                <input name="q" defaultValue={q} placeholder={each ? "Find a page (name or address)" : "Find a page type"} className="input h-8 w-56 text-[13px]" aria-label="Find a page" />
              </form>
            </div>
            <div className="overflow-x-auto">
              <table className="data">
                <thead>
                  <tr>
                    <th>{each ? "Page" : "Page type"}</th>
                    {COLS.map((c) => (
                      <th key={c.key} className="num whitespace-nowrap">
                        <Link href={link({ sort: c.key === "visits" ? null : c.key })} className={sort === c.key ? "font-semibold text-[var(--text-primary)] underline" : "hover:underline"} title={`Sort by ${c.label.toLowerCase()}`}>{c.label}</Link>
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
                      const shown = v == null ? "–" : k === "visits" ? r.people.toLocaleString() : k === "time" ? dur(v) : pct(v);
                      return (
                        <td key={k} className="num whitespace-nowrap">
                          {k === "share" && v != null ? <span className="inline-flex items-center gap-2"><MiniBar v={Math.min(1, v * 3)} color="var(--series-2)" w={44} />{shown}</span> : shown}
                          {k === "visits" && <div className="muted text-[11.5px]">{r.visits.toLocaleString()} visits</div>}
                          {f.compareRange && v != null && was != null && k !== "visits" && (v !== 0 || was !== 0) && <div className="text-[11.5px]"><Delta value={v} prev={was} pts={k !== "time"} good={COLS.find((c) => c.key === k)!.good} /></div>}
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
              </table>
            </div>
          </section>
          <Note>
            Every product page counts as one page type, because they share one layout: only the bottle changes. Open a page type to see each of its pages on its own.
            Checkout and Order confirmation come from Shopify&apos;s checkout; time and scroll can&apos;t be measured there.
          </Note>
        </>
      )}
    </Shell>
  );
}
