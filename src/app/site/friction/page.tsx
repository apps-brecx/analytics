import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { TrendChart } from "@/components/TrendChart";
import { Empty, Note, SiteTabs, Tile } from "@/components/site/Bits";
import { getFilters, qs } from "@/lib/filters";
import { clock, deviceOf, elementLabel, rate } from "@/lib/site/common";
import { errorGroups, frictionDaily, frictionGroups, overview } from "@/lib/site/queries";
import { InfoTip } from "@/components/ui/InfoTip";
import { vs } from "@/components/Card";
import { SpeedSection } from "@/components/site/SpeedSection";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 && v > 0 ? 1 : 0)}%`;
type Group = Awaited<ReturnType<typeof frictionGroups>>[number];

export default async function Friction({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const device = deviceOf(one(searchParams.dev));
  const dev = device === "all" ? null : device;
  const c = f.compareRange;
  const [groups, errors, daily, o, pGroups, pErrors, po] = await Promise.all([frictionGroups(f.range, device), errorGroups(f.range, device), frictionDaily(f.range, device), overview(f.range, device),
    c ? frictionGroups(c, device) : null, c ? errorGroups(c, device) : null, c ? overview(c, device) : null]);
  const cvr = rate(o.purchases, o.sessions);
  const rage = groups.filter((g) => g.type === "rage_click"), dead = groups.filter((g) => g.type === "dead_click");
  const sum = (a: Group[], k: "hits" | "sessions") => a.reduce((x, g) => x + g[k], 0);
  const hits = (a: Group[] | null, t: string) => (a ? sum(a.filter((g) => g.type === t), "hits") : null);

  const card = (g: Group) => {
    const watch = `/site/sessions${qs(f, { dev, type: g.type, el: g.el, text: g.text, page: g.pages === 1 ? g.path : null })}`;
    const bought = rate(g.purchases, g.sessions);
    const color = g.type === "rage_click" ? "var(--st-critical)" : "var(--st-warn)";
    return (
      <div key={`${g.type}|${g.el}|${g.text}`} className="card flex flex-col gap-2 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate font-medium" title={g.el}>{elementLabel(g.text, g.el)}</div>
            <div className="muted truncate text-xs" title={g.path}>on {g.path}{g.pages > 1 ? ` and ${g.pages - 1} more page${g.pages > 2 ? "s" : ""}` : ""}</div>
          </div>
          <div className="shrink-0 text-right"><div className="text-xl font-semibold tabular-nums">{g.sessions.toLocaleString()}</div><div className="muted text-xs">visits</div></div>
        </div>
        <div className="h-2 rounded bg-[var(--grid)]" title={`${pct(rate(g.sessions, o.sessions))} of all visits`}><div className="h-2 rounded" style={{ width: `${Math.max(1.5, Math.min(1, rate(g.sessions, Math.max(...groups.filter((x) => x.type === g.type).map((x) => x.sessions)))) * 100)}%`, background: color }} /></div>
        <div className="muted flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
          <span>{g.hits.toLocaleString()} times</span>
          <span>{pct(rate(g.mobile, g.hits))} on phones</span>
          {g.type === "rage_click" && g.silent > 0 && <span>{pct(rate(g.silent, g.hits))} got no reaction from the page</span>}
          <span className={g.sessions >= 10 && bought < cvr * 0.7 ? "font-semibold text-[var(--bad-text)]" : ""}>{pct(bought)} of these visits bought (site average {pct(cvr)})</span>
        </div>
        <div className="mt-auto flex gap-3 text-xs">
          <Link className="underline" href={watch}>▶ Watch {g.recorded ? `${g.recorded} recording${g.recorded === 1 ? "" : "s"}` : "these visits"}</Link>
          <Link className="underline" href={`/site/heatmaps${qs(f, { page: g.path, mode: g.type, dev: g.mobile > g.hits / 2 ? "mobile" : null })}`}>See it on the page</Link>
        </div>
      </div>
    );
  };

  return (
    <Shell path="/site/friction" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Problems</PageTitle>
        <span className="muted text-sm">{fmtRange(f.range)}</span>
      </div>
      <SiteTabs f={f} active="/site/friction" device={device} />
      <div className="muted flex flex-wrap gap-x-3 text-sm">
        <span>Jump to:</span>
        <a className="underline" href="#rage">Rage clicks</a>
        <a className="underline" href="#dead">Dead clicks</a>
        <a className="underline" href="#errors">Script errors</a>
        <a className="underline" href="#speed">Speed</a>
      </div>
      {!o.sessions ? <Empty title="No visits recorded for these dates" /> : (
        <>
          <section className="kpis grid-cols-2 lg:grid-cols-4">
            <Tile label="Rage clicks" info="rageClicks" value={sum(rage, "hits").toLocaleString()} sub={`in ${pct(rate(o.rage, o.sessions))} of visits`} status={rate(o.rage, o.sessions) >= 0.06 ? "bad" : rate(o.rage, o.sessions) >= 0.02 ? "warn" : "good"} vs={vs(sum(rage, "hits"), hits(pGroups, "rage_click"), "int", { good: "down" })} />
            <Tile label="Dead clicks" info="deadClicks" value={sum(dead, "hits").toLocaleString()} sub={`in ${pct(rate(o.dead, o.sessions))} of visits`} status={rate(o.dead, o.sessions) >= 0.2 ? "bad" : rate(o.dead, o.sessions) >= 0.08 ? "warn" : "good"} vs={vs(sum(dead, "hits"), hits(pGroups, "dead_click"), "int", { good: "down" })} />
            <Tile label="Script errors" info="scriptErrors" value={errors.length.toLocaleString()} sub={`${pct(rate(o.err, o.sessions))} of visits hit at least one`} status={rate(o.err, o.sessions) >= 0.25 ? "bad" : rate(o.err, o.sessions) >= 0.05 ? "warn" : "good"} vs={vs(errors.length, pErrors?.length, "int", { good: "down" })} />
            <Tile label="Site average" info="siteAverage" value={pct(cvr)} sub="of visits buy, for comparison below" vs={po?.sessions ? vs(cvr, rate(po.purchases, po.sessions), pct, { pts: true }) : undefined} />
          </section>

          {daily.length > 1 && (
            <section className="card p-4">
              <h2 className="section mb-2">Rage and dead clicks per day<InfoTip label="Rage and dead clicks per day" text="How many rage clicks and dead clicks were recorded each day. From our tracking, real people only." /></h2>
              <TrendChart fmt="int" height={200} data={daily} series={[{ key: "rage", label: "Rage clicks", color: "var(--series-8)" }, { key: "dead", label: "Dead clicks", color: "var(--series-4)" }]} />
            </section>
          )}

          <section id="rage" className="scroll-mt-20">
            <h2 className="section mb-1">Rage clicks: people hammering the same spot<InfoTip term="rageClicks" /></h2>
            <p className="muted mb-3 text-sm">Three or more fast clicks on one spot while the page does nothing, or five or more in a row. Usually a button that is slow, broken or confusing.</p>
            {rage.length ? <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">{rage.slice(0, 18).map(card)}</div> : <Empty title="No rage clicks in these dates" />}
          </section>

          <section id="dead" className="scroll-mt-20">
            <h2 className="section mb-1">Dead clicks: looks clickable, does nothing<InfoTip term="deadClicks" /></h2>
            <p className="muted mb-3 text-sm">Someone clicked a button, link, image or anything with a hand cursor, and the page did not change, load or scroll. Often images people expect to zoom, labels that look like buttons, or broken links.</p>
            {dead.length ? <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">{dead.slice(0, 18).map(card)}</div> : <Empty title="No dead clicks in these dates" />}
          </section>

          <section id="errors" className="card scroll-mt-20 overflow-x-auto p-4">
            <h2 className="section mb-1">Script errors on the site<InfoTip term="scriptErrors" /></h2>
            <p className="muted mb-3 text-sm">Pieces of the page that failed to run in the visitor&apos;s browser. The bar is the share of all visits that hit it.</p>
            <DataTable>
              <thead><tr><th>What failed</th><th>Visits affected</th><th className="num">Pages</th><th>First seen</th><th /></tr></thead>
              <tbody>
                {errors.map((e) => (
                  <tr key={e.msg}>
                    <td className="max-w-[30rem]">
                      <div className="truncate font-medium" title={e.msg}>{e.msg || "(no message)"}</div>
                      <div className="muted truncate text-xs">{e.file ? `in ${e.file}` : "source hidden by the browser"}{e.afterClick ? ` · ${e.afterClick}× right after a click${e.clickEl ? ` on ${elementLabel("", e.clickEl)}` : ""}` : ""}</div>
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="inline-block h-2 w-32 rounded bg-[var(--grid)] align-middle"><span className="block h-2 rounded" style={{ width: `${Math.min(1, rate(e.sessions, o.sessions)) * 100}%`, background: "var(--series-5)" }} /></span>
                      <span className="ml-2">{e.sessions.toLocaleString()}</span> <span className="muted text-xs">{pct(Math.min(1, rate(e.sessions, o.sessions)))}</span>
                    </td>
                    <td className="num">{e.pages}</td>
                    <td className="whitespace-nowrap">{clock(e.first)}</td>
                    <td className="whitespace-nowrap text-xs"><Link className="underline" href={`/site/sessions${qs(f, { dev, type: "js_error", msg: e.msg })}`}>▶ Watch</Link></td>
                  </tr>
                ))}
                {!errors.length && <tr><td colSpan={5} className="muted">No script errors recorded.</td></tr>}
              </tbody>
            </DataTable>
          </section>
          <Note>Rage and dead clicks recorded before this update used a looser rule (any three fast clicks; any click on plain text), so older days read higher. Positions on the page and &quot;got no reaction&quot; only exist for clicks after the update.</Note>
        </>
      )}
      <SpeedSection f={f} device={device} />
    </Shell>
  );
}
