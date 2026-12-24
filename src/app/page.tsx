import { SawAlerts } from "@/components/home/SawAlerts";
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { ModelPick } from "@/components/ui/ModelPick";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Change } from "@/components/Card";
import { Panel } from "@/components/Panel";
import { Suspense } from "react";
import { HomeBoard } from "@/components/home/HomeBoard";
import { WorthPanel, WorthSkeleton } from "@/components/home/WorthPanel";
import { AdsPanel, AdsSkeleton } from "@/components/home/AdsPanel";
import { adsChoice, type AdsPlatform } from "@/lib/home-ads";
import { getFilters, qs } from "@/lib/filters";
import { CARDS, SECTIONS, adAgg, attributedByChannel, computeTotals } from "@/lib/metrics";
import { homeSeries } from "@/lib/home-data";
import { OverviewPanel, OverviewSkeleton } from "@/components/home/Overview";
import { trackingStart, type OverviewOpts } from "@/lib/home-overview";
import { usd2 } from "@/lib/overview";
import { DEFAULT_STRIP, LAYOUT_KEY, OVERVIEW, chartLinesKey, cleanLayout, defaultLayout, personalLayoutKey, withChartLines, withNewBlocks, type OverviewType } from "@/lib/home-layout";
import { ownerState } from "@/lib/connect/owner";
import { viewerId } from "@/lib/viewer";
import { fmtDay, fmtRange } from "@/lib/days";
import { MODEL_LABELS, OVERLAPPING_MODELS } from "@/lib/attribution";
import { fmt } from "@/lib/format";
import { prisma } from "@/lib/db";
import { reportsOnHome } from "@/lib/reports/home";
import { myCards } from "@/lib/reports/store";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

/** Summary: a page of blocks (number tiles, charts, tables) that each person can rearrange for themselves with Customize. */
export default async function Summary({ searchParams }: { searchParams: SP }) {
  const [f, me, { canEdit }] = await Promise.all([getFilters(searchParams), viewerId(), ownerState()]);
  const mine = me ? personalLayoutKey(me) : null;
  const lines = me ? chartLinesKey(me) : null;
  const [cur, prev, daily, attr, ads, settings] = await Promise.all([
    computeTotals(f.range, f.channels),
    f.compareRange ? computeTotals(f.compareRange, f.channels) : Promise.resolve(null),
    homeSeries(f.range, f.channels),
    attributedByChannel(f.range, f.channels, f.model, f.window),
    adAgg(f.range),
    prisma.setting.findMany({ where: { key: { in: ["targets", "board_cards", LAYOUT_KEY, ...(mine ? [mine] : []), ...(lines ? [lines] : [])] } } }),
  ]);
  const get = (k: string) => settings.find((x) => x.key === k)?.value;
  const tgt = (get("targets") ?? {}) as Record<string, number>;
  const known = new Set(CARDS.map((c) => c.key));
  const spendBy: Record<string, number> = {};
  for (const a of ads) {
    const k = a.platform.startsWith("manual:") ? a.platform.slice(7) : `${a.platform}_paid`;
    spendBy[k] = (spendBy[k] ?? 0) + a.spend;
  }
  const platClaim: Record<string, number> = Object.fromEntries(ads.map((a) => [`${a.platform}_paid`, a.platValue]));
  const attrTotal = attr.reduce((s, r) => s + Number(r.revenue), 0);

  const val = (k: string) => cur[k] ?? 0;
  const pv = (k: string) => (prev ? prev[k] ?? 0 : null);
  const platforms = PLATFORMS.filter(([p]) => ["Spend", "Revenue", "PlatRevenue"].some((m) => val(`${p}${m}`)));
  const def = (k: string) => CARDS.find((c) => c.key === k)!;

  // The standard layout: the headline numbers picked earlier in Settings (or our six), the daily chart beside
  // "What to do next", and the overview sections. The per-section tables can be added with Customize.
  const board = ((get("board_cards") ?? []) as string[]).filter((k) => known.has(k));
  const strip = board.length ? board : DEFAULT_STRIP;
  const standard = defaultLayout(strip);
  // What this person sees: their own layout, else the default for everyone, else the standard one.
  // Layouts saved before the overview came out get it once, with the person's own blocks kept.
  const clean = (v: unknown) => { const l = cleanLayout(v, known); return l && withNewBlocks(l); };
  const teamDefault = clean(get(LAYOUT_KEY));
  const own = mine ? clean(get(mine)) : null;
  // Lines this person ticked on a chart with its "Lines" button sit on top of whichever layout they see.
  const layout = own ?? teamDefault ?? standard;
  const shown = lines ? withChartLines(layout, get(lines), known) : layout;
  const chartBase = Object.fromEntries(layout.blocks.flatMap((b) => (b.type === "chart" ? [[b.id, b.metrics]] : [])));

  // Charts added from custom reports: worked out here with the same dates, comparison and channels as the page.
  const [reports, savedCards] = await Promise.all([reportsOnHome(shown.blocks, { range: f.range, compare: f.compareRange, channels: f.channels }, qs(f)), myCards(me)]);

  // The Meta and Google ad sections stream in on their own; they are only worked out when they are on this person's page.
  const onPage = new Set(shown.blocks.map((b) => b.type));
  const adsOpts = { range: f.range, compareRange: f.compareRange, channels: f.channels, window: f.window, headerModel: f.model, keep: qs(f) };
  const adsPanel = (pl: AdsPlatform, label: string) => onPage.has(pl === "meta" ? "metaAds" : "googleAds")
    ? <Suspense key={JSON.stringify([pl, adsChoice(pl, searchParams, f.model), qs(f)])} fallback={<AdsSkeleton label={label} />}><AdsPanel platform={pl} choice={adsChoice(pl, searchParams, f.model)} o={adsOpts} /></Suspense>
    : <AdsSkeleton label={label} />;

  // Passing a section to the board is enough to run it, so a section that isn't on the page gets its placeholder instead.
  const worthPanel = onPage.has("worth") ? <Suspense fallback={<WorthSkeleton />}><WorthPanel keep={qs(f)} /></Suspense> : <WorthSkeleton />;

  // The overview sections: each streams in on its own, and only the ones on this person's page are worked out.
  const o: OverviewOpts = { range: f.range, compareRange: f.compareRange, channels: f.channels, model: f.model, window: f.window };
  const since = onPage.has("heading") ? await trackingStart() : null;
  const dates = fmtRange(f.range).replace(/, \d{4}$/, f.range.to.slice(0, 4) === f.today.slice(0, 4) ? "" : "$&");
  const overview = Object.fromEntries(OVERVIEW.map((t) => [t, onPage.has(t)
    ? <Suspense key={JSON.stringify([t, o])} fallback={<OverviewSkeleton type={t} />}><OverviewPanel type={t} o={o} totals={cur} prev={prev} keep={qs(f)} /></Suspense>
    : <OverviewSkeleton type={t} />])) as Record<OverviewType, React.ReactNode>;

  const platformsPanel = (
    <Panel title="Ad platforms" right={<span>Sales and ROAS use our model. &quot;Platform says&quot; comes from each platform&apos;s own reports, which overlap.</span>}>
      <DataTable className="min-w-[860px]">
        <thead><tr><th>Platform</th><th className="num">Spend</th><th className="num">Sales (our model)</th><th className="num">ROAS (our model)</th><th className="num">Sales (platform says)</th><th className="num">ROAS (platform says)</th><th className="num">CPM</th><th className="num">CTR</th><th className="num">CPC</th></tr></thead>
        <tbody>
          {platforms.map(([p, label]) => (
            <tr key={p}>
              <td className="font-medium"><ChannelLink channel={p} keep={qs(f)} label={label} /></td>
              {(["Spend", "Revenue", "Roas", "PlatRevenue", "PlatRoas", "Cpm", "Ctr", "Cpc"] as const).map((m) => {
                const k = `${p}${m}`, d = def(k);
                return <td key={m} title={d.formula} className={`num ${m === "Revenue" || m === "Roas" ? "font-semibold" : m.startsWith("Plat") ? "muted" : ""}`}>{fmt(val(k), d.fmt)}{prev && <div className="text-xs font-normal"><Change def={d} value={val(k)} prev={pv(k)} /></div>}</td>;
              })}
            </tr>
          ))}
          {!platforms.length && <tr><td colSpan={9} className="muted">No ad spend or ad sales in this period.</td></tr>}
        </tbody>
      </DataTable>
    </Panel>
  );

  const attributionPanel = (
    <Panel title={`Sales by channel (${f.window}-day window)`} right={<><ModelPick value={f.model} /><Link className="link font-medium" href={`/marketing${qs(f)}`}>All channels</Link></>}>
      <DataTable className="min-w-[760px]">
        <thead>
          <tr><th>Channel</th><th className="num">Spend</th><th className="num">Orders</th><th className="num">Sales</th><th>Share of sales</th><th className="num">ROAS</th><th className="num">Platform says</th><th className="num">Over-claim</th></tr>
        </thead>
        <tbody>
          {attr.map((r) => {
            const rev = Number(r.revenue), sp = spendBy[r.channel] ?? 0, claim = platClaim[r.channel];
            const share = attrTotal ? rev / attrTotal : 0;
            return (
              <tr key={r.channel}>
                <td className="font-medium"><ChannelLink channel={r.channel} keep={qs(f)} /></td>
                <td className="num">{sp ? fmt(sp, "money") : "–"}</td>
                <td className="num">{Number(r.orders).toFixed(1)}</td>
                <td className="num font-semibold">{fmt(rev, "money")}</td>
                <td><div className="flex items-center gap-2"><div className="h-1.5 w-28 bg-[var(--grid)]"><div className="h-1.5 bg-[var(--series-1)]" style={{ width: `${Math.min(100, share * 100)}%` }} /></div><span className="w-12 text-right tabular-nums">{fmt(share, "pct")}</span></div></td>
                <td className="num">{sp ? fmt(rev / sp, "ratio") : "–"}</td>
                <td className="num muted">{claim ? fmt(claim, "money") : "–"}</td>
                <td className="num">{claim && rev ? <span className={claim > rev ? "text-[var(--warn-text)]" : ""}>{claim >= rev ? "+" : "\u2212"}{Math.abs((claim / rev - 1) * 100).toFixed(0)}%</span> : "–"}</td>
              </tr>
            );
          })}
          {!attr.length && <tr><td colSpan={8} className="muted">No attribution yet. It runs nightly once orders and pixel data exist.</td></tr>}
        </tbody>
      </DataTable>
      <p className="muted border-t border-[var(--grid)] px-3.5 py-2 text-xs">
        {OVERLAPPING_MODELS.includes(f.model)
          ? <>{MODEL_LABELS[f.model]} gives the whole order to every channel the customer clicked, like the ad platforms do, so attributed revenue adds up to more than real sales. </>
          : <>Credited sales add up to the net sales of the selected channels. </>}
        Over-claim is how much more revenue a platform reports for itself than our model credits it.
      </p>
    </Panel>
  );

  return (
    <Shell path="/" sp={searchParams}>
      <SawAlerts />
      <HomeBoard canEdit={canEdit}
        layout={shown} chartBase={chartBase} standard={teamDefault ?? standard} personal={Boolean(own)}
        cards={CARDS} sections={SECTIONS} sectionTitles={SECTION_TITLES}
        cur={cur} prev={prev} daily={daily} targets={tgt} keep={qs(f)} reports={reports} savedCards={savedCards}
        ctx={{ range: f.range, compare: f.compare === "none" ? null : f.compareRange, compareMode: f.compare, preset: f.preset, channels: f.channels, today: f.today }}
        fixed={{ platforms: platformsPanel, attribution: attributionPanel, worth: worthPanel, metaAds: adsPanel("meta", "Meta Ads"), googleAds: adsPanel("google", "Google Ads"), ...overview }}
        headSubs={{ dates, ads: `${dates}.${cur.breakEvenRoas ? ` Ads need ${usd2(cur.breakEvenRoas)} in sales for every $1 to break even` : ""}`, site: since && since > f.range.from ? `Since ${fmtDay(since, false)}, when visit tracking started` : dates }}
        head={
          <>{fmtRange(f.range)}{f.compareRange ? `, compared with ${fmtRange(f.compareRange)}` : ""}</>
        }
      />
    </Shell>
  );
}

const PLATFORMS = [["meta", "Meta"], ["google", "Google Ads"], ["tiktok", "TikTok"]] as const;
const SECTION_TITLES: Record<string, string> = { Marketing: "Marketing efficiency", "Email & SMS": "Email and SMS" };
