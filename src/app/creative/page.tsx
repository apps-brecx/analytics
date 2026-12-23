import { PageTitle } from "@/components/PageTitle";
import { TableTools } from "@/components/ui/TableTools";
import { DataTable, TableNote } from "@/components/ui/DataTable";
import Link from "next/link";
import { ModelPick } from "@/components/ui/ModelPick";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { adHref } from "@/lib/search";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { vs } from "@/components/Card";
import { getFilters, qs } from "@/lib/filters";
import { creatives, type CreativeRow } from "@/lib/creative";
import { verdict } from "@/lib/ad-verdict";
import { byModel } from "@/lib/attribution";
import { fmt, fmtCredit } from "@/lib/format";
import { InfoTip } from "@/components/ui/InfoTip";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const rate = (a: number, b: number) => (b ? a / b : 0);
const PLATFORM: Record<string, string> = { meta: "Meta", google: "Google", tiktok: "TikTok" };

const SORTS: Record<string, [string, (r: CreativeRow) => number]> = {
  spend: ["Spend", (r) => r.spend], revenue: ["Credited revenue", (r) => r.revenue], roas: ["ROAS", (r) => rate(r.revenue, r.spend)],
  ncroas: ["New-customer ROAS", (r) => rate(r.newRevenue, r.spend)], ctr: ["CTR", (r) => rate(r.clicks, r.impressions)], hook: ["Hook rate", (r) => rate(r.video3s, r.impressions)],
};

const toneClass = (t: string) => (t === "good" ? "text-[var(--good-text)]" : t === "bad" ? "text-[var(--bad-text)]" : "muted");

export default async function Creative({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const sort = one(searchParams.sort) ?? "spend";
  const platform = one(searchParams.platform);
  const [all, prevAll] = await Promise.all([
    creatives({ range: f.range, channels: f.channels, model: f.model, window: f.window }),
    f.compareRange ? creatives({ range: f.compareRange, channels: f.channels, model: f.model, window: f.window }) : Promise.resolve(null),
  ]);
  const rows = all.filter((r) => !platform || r.platform === platform).sort((a, b) => (SORTS[sort] ?? SORTS.spend)[1](b) - (SORTS[sort] ?? SORTS.spend)[1](a));
  // Headline figures, worked out the same way for these dates and for the comparison dates.
  const head = (list: CreativeRow[]) => {
    const tot = list.reduce((s, r) => ({ spend: s.spend + r.spend, revenue: s.revenue + r.revenue, imp: s.imp + r.impressions, clk: s.clk + r.clicks }), { spend: 0, revenue: 0, imp: 0, clk: 0 });
    const avgRoas = rate(tot.revenue, tot.spend);
    const verdicts = list.map((r) => verdict(r, avgRoas));
    return { tot, avgRoas, verdicts, withSpend: list.filter((r) => r.spend > 0).length, winners: verdicts.filter((v) => v.tone === "good").length, losing: verdicts.filter((v) => v.tone === "bad").length };
  };
  const { tot, avgRoas, verdicts, withSpend, winners, losing } = head(rows);
  const was = prevAll ? head(prevAll.filter((r) => !platform || r.platform === platform)) : null;

  if (!all.length) {
    return (
      <Shell path="/creative" sp={searchParams}>
        <PageTitle>Ads</PageTitle>
        <div className="card p-4 text-sm">No ad data yet. Connect Meta, Google Ads and TikTok (see Connections) and every ad shows here with its real, credited results.</div>
      </Shell>
    );
  }

  return (
    <Shell path="/creative" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <PageTitle>Ads</PageTitle>
        <span className="muted text-sm">Every ad, credited by {byModel(f.model)} · {fmtRange(f.range)}</span>
      </div>

      <section className="kpis grid-cols-2 md:grid-cols-6">
        <Stat label="Ads with spend" v={fmt(withSpend, "int")} info="adsWithSpend" vs={vs(withSpend, was?.withSpend, "int", { good: "neutral" })} />
        <Stat label="Spend" v={fmt(tot.spend, "money")} info="spend" vs={vs(tot.spend, was?.tot.spend, "money", { good: "neutral" })} />
        <Stat label="Credited ROAS" v={fmt(avgRoas, "ratio")} info="creditedRoas" vs={was?.tot.spend ? vs(avgRoas, was.avgRoas, "ratio") : undefined} />
        <Stat label="CTR" v={fmt(rate(tot.clk, tot.imp), "pct")} info="ctr" vs={was?.tot.imp ? vs(rate(tot.clk, tot.imp), rate(was.tot.clk, was.tot.imp), "pct") : undefined} />
        <Stat label="Winners" v={fmt(winners, "int")} info="winners" vs={vs(winners, was?.winners, "int")} />
        <Stat label="Tiring or losing" v={fmt(losing, "int")} hint={`${fmt(rows.filter((_, i) => verdicts[i].tone === "bad").reduce((s, r) => s + r.spend, 0), "money")} spend`} info="tiring" vs={vs(losing, was?.losing, "int", { good: "down" })} />
      </section>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="section mr-1">Platform</span>
        <span className="seg seg-wrap" role="group" aria-label="Platform">
        {[null, "meta", "google", "tiktok"].map((p) => (
          <Link prefetch={false} key={p ?? "all"} href={`/creative${qs(f, { platform: p, sort })}`} className={p === platform ? "on" : ""} aria-current={p === platform ? "true" : undefined}>{p ? PLATFORM[p] : "All"}</Link>
        ))}
        </span>
        <span className="section ml-4 mr-1">Top 12 cards by</span>
        <span className="seg seg-wrap" role="group" aria-label="Top 12 cards by">
        {Object.entries(SORTS).map(([k, [label]]) => (
          <Link prefetch={false} key={k} href={`/creative${qs(f, { platform, sort: k })}`} className={k === sort ? "on" : ""} aria-current={k === sort ? "true" : undefined}>{label}</Link>
        ))}
        </span>
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {rows.slice(0, 12).map((r, i) => (
          <div key={r.platform + r.key} className="card overflow-hidden">
            <div className="flex aspect-square items-center justify-center bg-[var(--grid)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {r.thumbnail ? <img src={r.thumbnail} alt="" className="h-full w-full object-cover" /> : <span className="muted flex flex-col items-center gap-1 text-xs"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 16l5-5 4 4 3-3 6 6" /></svg>{r.format === "video" ? "Video ad · no preview" : r.format === "image" ? "Image ad · no preview" : "No preview"}</span>}
            </div>
            <div className="space-y-0.5 p-2 text-xs">
              <div className="truncate font-medium" title={r.name}>{r.name}</div>
              <div className="muted">{PLATFORM[r.platform ?? ""]} · {fmt(r.spend, "money")} spend</div>
              <div>ROAS <b>{r.spend ? fmt(rate(r.revenue, r.spend), "ratio") : "–"}</b> · CTR {fmt(rate(r.clicks, r.impressions), "pct")}</div>
              <div className={toneClass(verdicts[i].tone)}>{verdicts[i].text}</div>
            </div>
          </div>
        ))}
      </section>

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="section">All ads</h2><div className="table-tools"><TableTools table="ads-all" name="Ads" lock={2} cols={["", "Ad", "Platform", "Spend", "CPM", "CTR", "Hook rate", "Watched to end", "Orders", "Sales", "ROAS", "New-customer ROAS", "ROAS (platform says)", "Verdict"]} off={["CPM", "Watched to end", "New-customer ROAS"]} /><ModelPick value={f.model} /></div></div>
        <DataTable id="ads-all">
          <thead>
            <tr><th className="sel-cell"><SelectAll kind="ad" ids={rows.filter((r) => r.platform && r.key !== "(unknown)").map((r) => `${r.platform}:ad:${r.key}`)} label="Tick every ad in the table" /></th><th>Ad</th><th>Platform</th><th className="num"><InfoTip term="spend" />Spend</th><th className="num"><InfoTip term="cpm" />CPM</th><th className="num"><InfoTip term="ctr" />CTR</th><th className="num"><InfoTip term="hookRate" />Hook rate</th><th className="num"><InfoTip term="watchedToEnd" />Watched to end</th>
              <th className="num"><InfoTip term="creditedOrders" />Orders</th><th className="num"><InfoTip term="creditedRevenue" />Sales</th><th className="num"><InfoTip term="roas" />ROAS</th><th className="num"><InfoTip term="ncRoas" />New-customer ROAS</th><th className="num"><InfoTip term="platformRoas" />ROAS (platform says)</th><th><InfoTip term="verdict" />Verdict</th></tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.platform + r.key}>
                <td className="sel-cell">{r.platform && r.key !== "(unknown)" && <SelectBox kind="ad" id={`${r.platform}:ad:${r.key}`} label={`Tick ${r.name}`} />}</td>
                <td className="max-w-[20rem] truncate" title={r.name}>{r.platform && r.key !== "(unknown)" ? <Link className="rec-link" href={`${adHref(`${r.platform}:ad:${r.key}`)}${qs(f)}`}>{r.name}</Link> : r.name}</td>
                <td>{r.platform ? <ChannelLink channel={r.platform} keep={qs(f)} label={PLATFORM[r.platform]} /> : ""}</td>
                <td className="num">{fmt(r.spend, "money")}</td>
                <td className="num">{r.impressions ? fmt((r.spend / r.impressions) * 1000, "money") : "–"}</td>
                <td className="num">{r.impressions ? fmt(rate(r.clicks, r.impressions), "pct") : "–"}</td>
                <td className="num">{r.video3s ? fmt(rate(r.video3s, r.impressions), "pct") : "–"}</td>
                <td className="num">{r.videoP100 ? fmt(rate(r.videoP100, r.video3s), "pct") : "–"}</td>
                <td className="num">{fmtCredit(r.orders)}</td>
                <td className="num">{fmt(r.revenue, "money")}</td>
                <td className="num">{r.spend ? fmt(rate(r.revenue, r.spend), "ratio") : "–"}</td>
                <td className="num">{r.spend ? fmt(rate(r.newRevenue, r.spend), "ratio") : "–"}</td>
                <td className="num">{r.spend && r.platValue ? fmt(rate(r.platValue, r.spend), "ratio") : "–"}</td>
                <td className={`whitespace-nowrap text-xs ${toneClass(verdicts[i].tone)}`}>{verdicts[i].text}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
        <TableNote>Hook rate = 3-second video views / impressions. Watched to end = full views / 3-second views. &quot;Tiring&quot; = CTR in its last 7 days is 30%+ below its first 7. Winner / losing = credited ROAS vs the average of these ads ({fmt(avgRoas, "ratio")}).</TableNote>
        {Object.entries(all.untied).filter(([p]) => !platform || p === platform).map(([p, u]) => (
          <p key={p} className="muted mt-1 text-xs">{PLATFORM[p] ?? p}: {fmt(u.revenue, "money")} of credited sales ({fmtCredit(u.orders)} orders) can&apos;t be tied to one ad, so they are in no row above{p === "google" ? " (Performance Max and Shopping clicks, or a visit our tracking didn't see with Google's click id)" : " (the ad link didn't say which ad)"}. They still count on the {PLATFORM[p] ?? p} channel totals.</p>
        ))}
      </section>
    </Shell>
  );
}
