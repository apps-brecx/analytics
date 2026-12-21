import Link from "next/link";
import { ModelHeadRow } from "@/components/ui/ModelPick";
import { SpendCell } from "@/components/marketing/NoCost";
import { platformClaims } from "@/lib/attribution-report";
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
import { LAYOUT_KEY, chartLinesKey, cleanLayout, defaultLayout, personalLayoutKey, withChartLines, withNewBlocks } from "@/lib/home-layout";
import { viewerId } from "@/lib/viewer";
import { fmtRange } from "@/lib/days";
import { MODEL_LABELS, OVERLAPPING_MODELS } from "@/lib/attribution";
import { fmt } from "@/lib/format";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

/** Summary: a page of blocks (number tiles, charts, tables) that each person can rearrange for themselves with Customize. */
export default async function Summary({ searchParams }: { searchParams: SP }) {
  const [f, me] = await Promise.all([getFilters(searchParams), viewerId()]);
  const mine = me ? personalLayoutKey(me) : null;
  const lines = me ? chartLinesKey(me) : null;
  const [cur, prev, daily, attr, ads, claims, settings] = await Promise.all([
    computeTotals(f.range, f.channels),
    f.compareRange ? computeTotals(f.compareRange, f.channels) : Promise.resolve(null),
    homeSeries(f.range, f.channels),
    attributedByChannel(f.range, f.channels, f.model, f.window),
    adAgg(f.range),
    platformClaims(f.range),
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
  // Klaviyo's own claim for Email / SMS. While Shopify Email also sends it covers only part of Email (partial).
  for (const ch of ["email", "sms"]) if (claims[ch]) platClaim[ch] = claims[ch].value;
  const attrTotal = attr.reduce((s, r) => s + Number(r.revenue), 0);

  const val = (k: string) => cur[k] ?? 0;
  const pv = (k: string) => (prev ? prev[k] ?? 0 : null);
  const platforms = PLATFORMS.filter(([p]) => ["Spend", "Revenue", "PlatRevenue"].some((m) => val(`${p}${m}`)));
  const def = (k: string) => CARDS.find((c) => c.key === k)!;

  // The standard layout: the headline numbers picked earlier in Settings (or our six), the daily chart beside
  // "Worth a look", and the two channel panels. The per-section tables can be added back with Customize.
  const board = ((get("board_cards") ?? []) as string[]).filter((k) => known.has(k));
  const strip = board.length ? board : DEFAULT_STRIP;
  const standard = defaultLayout(strip, platforms.length > 0);
  // What this person sees: their own layout, else the default for everyone, else the standard one.
  // Saved layouts get blocks that came out after they were saved (the ad sections), once.
  const clean = (v: unknown) => { const l = cleanLayout(v, known); return l && withNewBlocks(l); };
  const teamDefault = clean(get(LAYOUT_KEY));
  const own = mine ? clean(get(mine)) : null;
  // Lines this person ticked on a chart with its "Lines" button sit on top of whichever layout they see.
  const layout = own ?? teamDefault ?? standard;
  const shown = lines ? withChartLines(layout, get(lines), known) : layout;
  const chartBase = Object.fromEntries(layout.blocks.flatMap((b) => (b.type === "chart" ? [[b.id, b.metrics]] : [])));

  // The Meta and Google ad sections stream in on their own; they are only worked out when they are on this person's page.
  const onPage = new Set(shown.blocks.map((b) => b.type));
  const adsOpts = { range: f.range, compareRange: f.compareRange, channels: f.channels, window: f.window, headerModel: f.model, keep: qs(f) };
  const adsPanel = (pl: AdsPlatform, label: string) => onPage.has(pl === "meta" ? "metaAds" : "googleAds")
    ? <Suspense key={JSON.stringify([pl, adsChoice(pl, searchParams, f.model), qs(f)])} fallback={<AdsSkeleton label={label} />}><AdsPanel platform={pl} choice={adsChoice(pl, searchParams, f.model)} o={adsOpts} /></Suspense>
    : <AdsSkeleton label={label} />;

  const platformsPanel = (
    <Panel title="Ad platforms" right={<span>Revenue and ROAS use our model. Platform-reported figures come from each platform and overlap.</span>}>
      <table className="data min-w-[860px]">
        <thead><tr><th>Platform</th><th className="num">Spend</th><th className="num">Revenue (our model)</th><th className="num">ROAS (our model)</th><th className="num">Revenue (platform-reported)</th><th className="num">ROAS (platform-reported)</th><th className="num">CPM</th><th className="num">CTR</th><th className="num">CPC</th></tr></thead>
        <tbody>
          {platforms.map(([p, label]) => (
            <tr key={p}>
              <td className="font-medium"><ChannelLink channel={p} keep={qs(f)} label={label} /></td>
              {(["Spend", "Revenue", "Roas", "PlatRevenue", "PlatRoas", "Cpm", "Ctr", "Cpc"] as const).map((m) => {
                const k = `${p}${m}`, d = def(k);
                return <td key={m} title={d.formula} className={`num ${m === "Revenue" || m === "Roas" ? "font-semibold" : m.startsWith("Plat") ? "muted" : ""}`}>{fmt(val(k), d.fmt)}{prev && <div className="text-[11px] font-normal"><Change def={d} value={val(k)} prev={pv(k)} /></div>}</td>;
              })}
            </tr>
          ))}
          {!platforms.length && <tr><td colSpan={9} className="muted">No ad spend or ad revenue in this period.</td></tr>}
        </tbody>
      </table>
    </Panel>
  );

  const attributionPanel = (
    <Panel title={`Attributed revenue by channel (${MODEL_LABELS[f.model]}, ${f.window}-day window)`} right={<Link className="link font-medium" href={`/attribution${qs(f)}`}>See attribution</Link>}>
      <table className="data min-w-[760px]">
        <thead>
          <ModelHeadRow before={2} span={4} after={2} value={f.model} />
          <tr><th>Channel</th><th className="num">Spend</th><th className="num">Orders</th><th className="num">Revenue</th><th>Share of revenue</th><th className="num">ROAS</th><th className="num">Platform-reported</th><th className="num">Over-reported</th></tr>
        </thead>
        <tbody>
          {attr.map((r) => {
            const rev = Number(r.revenue), sp = spendBy[r.channel] ?? 0, claim = platClaim[r.channel];
            const share = attrTotal ? rev / attrTotal : 0;
            return (
              <tr key={r.channel}>
                <td className="font-medium"><ChannelLink channel={r.channel} keep={qs(f)} /></td>
                <td className="num"><SpendCell channel={r.channel} spend={sp}>{sp ? fmt(sp, "money") : "–"}</SpendCell></td>
                <td className="num">{Number(r.orders).toFixed(1)}</td>
                <td className="num font-semibold">{fmt(rev, "money")}</td>
                <td><div className="flex items-center gap-2"><div className="h-1.5 w-28 bg-[var(--grid)]"><div className="h-1.5 bg-[var(--series-1)]" style={{ width: `${Math.min(100, share * 100)}%` }} /></div><span className="w-12 text-right tabular-nums">{fmt(share, "pct")}</span></div></td>
                <td className="num">{sp ? fmt(rev / sp, "ratio") : "–"}</td>
                <td className="num muted" title={claims[r.channel]?.partial}>{claim ? <>{fmt(claim, "money")}{claims[r.channel]?.partial && <span className="block text-xs">Klaviyo only</span>}</> : "–"}</td>
                <td className="num">{claim && rev && !claims[r.channel]?.partial ? <span className={claim > rev ? "text-[var(--warn-text)]" : ""}>{claim >= rev ? "+" : "\u2212"}{Math.abs((claim / rev - 1) * 100).toFixed(0)}%</span> : "–"}</td>
              </tr>
            );
          })}
          {!attr.length && <tr><td colSpan={8} className="muted">No attribution yet. It runs nightly once orders and pixel data exist.</td></tr>}
        </tbody>
      </table>
      <p className="muted border-t border-[var(--grid)] px-3.5 py-2 text-xs">
        {OVERLAPPING_MODELS.includes(f.model)
          ? <>{MODEL_LABELS[f.model]} gives the whole order to every channel the customer clicked, like the ad platforms do, so attributed revenue adds up to more than real sales. </>
          : <>Attributed revenue adds up to the net sales of the selected channels. </>}
        Over-reported is how much more revenue a platform reports for itself than our model credits it.
      </p>
    </Panel>
  );

  return (
    <Shell path="/" sp={searchParams}>
      <HomeBoard
        layout={shown} chartBase={chartBase} standard={teamDefault ?? standard} personal={Boolean(own)}
        cards={CARDS} sections={SECTIONS} sectionTitles={SECTION_TITLES}
        cur={cur} prev={prev} daily={daily} targets={tgt} keep={qs(f)}
        fixed={{ platforms: platformsPanel, attribution: attributionPanel, worth: <Suspense fallback={<WorthSkeleton />}><WorthPanel keep={qs(f)} /></Suspense>, metaAds: adsPanel("meta", "Meta Ads"), googleAds: adsPanel("google", "Google Ads") }}
        head={
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="page">Home</h1>
            <span className="muted">
              {fmtRange(f.range)}
              {f.compareRange ? `, compared with ${fmtRange(f.compareRange)}` : ""}
            </span>
          </div>
        }
      />
    </Shell>
  );
}

const DEFAULT_STRIP = ["netSales", "orders", "aov", "adSpend", "mer", "contribution"];
const PLATFORMS = [["meta", "Meta"], ["google", "Google Ads"], ["tiktok", "TikTok"]] as const;
const SECTION_TITLES: Record<string, string> = { Marketing: "Marketing efficiency", "Email & SMS": "Email and SMS" };
