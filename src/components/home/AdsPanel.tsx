import Link from "next/link";
import { Panel } from "@/components/Panel";
import { Stat } from "@/components/Stat";
import { vs } from "@/components/Card";
import { InfoTip } from "@/components/ui/InfoTip";
import { AdsControls } from "@/components/home/AdsControls";
import { MODEL_HELP, MODEL_LABELS, ALL_MODELS, type Model } from "@/lib/attribution";
import { ACTIVE } from "@/lib/marketing";
import type { AdRow } from "@/lib/marketing";
import { PER_SIDE, PLATFORM_NAME, adsSection, levelWords, type AdsChoice, type AdsPlatform, type Rank } from "@/lib/home-ads";
import { adHref, usd } from "@/lib/search";
import { fmt } from "@/lib/format";
import type { Range } from "@/lib/tz";

const rate = (a: number, b: number) => (b ? a / b : 0);
const statusWord = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, " ");
/** Short model name for column titles: "ROAS (ours)" for our model, "ROAS (Linear)" for the others. */
const modelShort = (m: Model) => (m === "house" ? "ours" : MODEL_LABELS[m].replace(/ \(.*\)$/, ""));

const RANK_LABEL = (p: string, m: Model): Record<Rank, string> => ({
  roas: `ROAS (${modelShort(m)})`, platRoas: `ROAS (${p} reports)`, revenue: `Sales (${modelShort(m)})`, cpa: "Cost per order", ctr: "CTR",
});

type Opts = { range: Range; compareRange: Range | null; channels: string[]; window: number; headerModel: Model; keep: string };

/**
 * One ad platform on Home: its totals for the dates (with the change vs the comparison dates), then its best and worst
 * ads, ad sets or campaigns by the measure picked. Rendered on the server and streamed in, so the rest of Home never
 * waits for it.
 */
export async function AdsPanel({ platform, choice, o }: { platform: AdsPlatform; choice: AdsChoice; o: Opts }) {
  const s = await adsSection(platform, choice, o);
  const name = PLATFORM_NAME[platform], m = s.choice.model, level = s.choice.level;
  const [plural, single] = levelWords(platform, level);
  const t = s.totals, p = s.prev;
  const labels = RANK_LABEL(name, m);
  const ourRoas = `ROAS (${modelShort(m)})`;
  // Links keep the dates and use this section's model, so the channel page shows the same numbers.
  const withModel = (extra: Record<string, string>) => {
    const q = new URLSearchParams(o.keep.replace(/^\?/, ""));
    if (m !== "house") q.set("model", m); else q.delete("model");
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    const x = q.toString();
    return x ? `?${x}` : "";
  };
  const pageHref = `/marketing/${s.page.slug}${withModel(level === "campaign" ? {} : { level })}`;
  const has = t.spend > 0 || t.revenue > 0 || t.impressions > 0;

  const controls = (
    <AdsControls
      platform={platform}
      levels={s.levels.map((l) => [l, levelWords(platform, l)[0]])} level={level}
      models={ALL_MODELS.map((x) => ({ value: x, label: MODEL_LABELS[x], tip: MODEL_HELP[x], hint: x === o.headerModel ? "Same as the page" : undefined }))} model={m} headerModel={o.headerModel}
      ranks={(Object.keys(labels) as Rank[]).map((r) => ({ value: r, label: labels[r] }))} rank={s.choice.rank}
    />
  );

  return (
    <Panel title={<Link href={pageHref} className="hover:underline">{s.page.label}</Link>} right={controls}>
      {!has ? (
        <div className="panel-body muted text-sm">No {name} ad spend or {name} sales in these dates.</div>
      ) : (
        <>
          <section className="kpis ads-kpis grid-cols-2 md:grid-cols-4 xl:grid-cols-8">
              <Stat label="Spend" v={fmt(t.spend, "money")} info="spend" vs={vs(t.spend, p?.spend, "money", { good: "neutral" })} />
              <Stat label={`Sales (${modelShort(m)})`} v={fmt(t.revenue, "money")} info="creditedRevenue" vs={vs(t.revenue, p?.revenue, "money")} />
              <Stat label={ourRoas} v={t.spend ? fmt(rate(t.revenue, t.spend), "ratio") : "–"} info="roas" vs={t.spend && p?.spend ? vs(rate(t.revenue, t.spend), rate(p.revenue, p.spend), "ratio") : undefined} />
              <Stat label={`ROAS (${name})`} infoExtra={`What ${name} itself reports. It counts people who only saw an ad, so it is usually higher than ours.`} v={t.spend ? fmt(rate(t.platValue, t.spend), "ratio") : "–"} info="platformRoas" vs={t.spend && p?.spend ? vs(rate(t.platValue, t.spend), rate(p.platValue, p.spend), "ratio") : undefined} />
              <Stat label={`Orders (${modelShort(m)})`} v={fmt(t.orders, "int")} info="creditedOrders" vs={vs(t.orders, p?.orders, "int")} />
              <Stat label="Cost per order" v={t.orders >= 0.5 ? usd(t.spend / t.orders) : "–"} info="cpa" vs={t.orders >= 0.5 && p && p.orders >= 0.5 ? vs(t.spend / t.orders, p.spend / p.orders, "money", { good: "down" }) : undefined} />
              <Stat label="Impressions" v={fmt(t.impressions, "int")} infoText="How many times the ads were shown, as the platform reports it." vs={vs(t.impressions, p?.impressions, "int")} />
              <Stat label="CTR" v={t.impressions ? fmt(rate(t.clicks, t.impressions), "pct") : "–"} info="ctr" vs={t.impressions && p?.impressions ? vs(rate(t.clicks, t.impressions), rate(p.clicks, p.impressions), "pct") : undefined} />
          </section>
          <table className="data min-w-[1040px]">
            <thead>
              <tr>
                <th>{single}</th>
                <th className="num">Spend<InfoTip term="spend" /></th>
                <th className="num">Impressions<InfoTip label="Impressions" text="How many times the ads were shown, as the platform reports it." /></th>
                <th className="num">CTR<InfoTip term="ctr" /></th>
                <th className="num">CPC<InfoTip term="cpc" /></th>
                <th className="num">Orders<InfoTip term="creditedOrders" /></th>
                <th className="num">Cost per order<InfoTip term="cpa" /></th>
                <th className="num">Sales ({modelShort(m)})<InfoTip term="creditedRevenue" /></th>
                <th className="num">{ourRoas}<InfoTip term="roas" /></th>
                <th className="num">ROAS ({name} reports)<InfoTip term="platformRoas" /></th>
              </tr>
            </thead>
            <tbody>
              {s.ranked.ranked <= 2 * PER_SIDE
                ? s.ranked.ranked > 0 && <Group label={`${s.ranked.ranked === 1 ? `Only ${single.toLowerCase()}` : `All ${s.ranked.ranked}`} by ${labels[s.choice.rank]}, best first`} rows={[...s.ranked.best, ...[...s.ranked.worst].reverse()]} rank={s.choice.rank} keep={withModel({})} parentShown={level !== "campaign"} />
                : <Group label={`Best ${PER_SIDE} by ${labels[s.choice.rank]}`} rows={s.ranked.best} rank={s.choice.rank} keep={withModel({})} parentShown={level !== "campaign"} tone="good" />}
              {s.ranked.ranked > 2 * PER_SIDE && <Group label={`Worst ${PER_SIDE} by ${labels[s.choice.rank]}`} rows={s.ranked.worst} rank={s.choice.rank} keep={withModel({})} parentShown={level !== "campaign"} tone="bad" />}
              {!s.ranked.ranked && <tr><td colSpan={10} className="muted">No {plural.toLowerCase()} with at least {usd(s.ranked.min)} spend in these dates.</td></tr>}
            </tbody>
          </table>
          <p className="muted border-t border-[var(--grid)] px-3.5 py-2 text-xs">
            {s.ranked.ranked} {plural.toLowerCase()} ranked{s.ranked.ranked > 2 * PER_SIDE ? `, showing the top and bottom ${PER_SIDE}` : ""}.
            {s.ranked.small > 0 && <> {s.ranked.small} with less than {usd(s.ranked.min)} spend each ({fmt(s.ranked.smallSpend, "money")} together) are left out: too little spend to judge.</>}
            {s.untied >= 1 && <> {fmt(s.untied, "money")} of {name} sales ({fmt(rate(s.untied, t.revenue), "pct")}) can&apos;t be tied to one {single.toLowerCase()} because the ad link didn&apos;t name it; it is in the totals above, not in the rows.</>}
            {s.spendOutside >= 1 && <> {fmt(s.spendOutside, "money")} of spend ({fmt(rate(s.spendOutside, t.spend), "pct")}) isn&apos;t reported per {single.toLowerCase()}{platform === "google" && level === "ad" ? <>: Performance Max has asset groups, not single ads (see Ad groups)</> : ""}.</>}
            {platform === "google" && level === "adset" && <> Performance Max asset groups are listed with the ad groups.</>}
            {" "}<Link className="rec-link" href={pageHref}>See all {name} {plural.toLowerCase()}</Link>
          </p>
        </>
      )}
    </Panel>
  );
}

function Group({ label, rows, rank, keep, parentShown, tone }: { label: string; rows: AdRow[]; rank: Rank; keep: string; parentShown: boolean; tone?: "good" | "bad" }) {
  const on = (r: Rank) => (r === rank ? "font-semibold" : "");
  return (
    <>
      <tr className="ads-group"><td colSpan={10} className={tone === "good" ? "text-[var(--good-text)]" : tone === "bad" ? "text-[var(--bad-text)]" : ""}>{label}</td></tr>
      {rows.map((r) => (
        <tr key={r.key}>
          <td className="max-w-[24rem]">
            <div className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {r.thumbnail && <img src={r.thumbnail} alt="" width={28} height={28} className="h-7 w-7 shrink-0 rounded border border-[var(--border)] object-cover" />}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Link className="rec-link truncate" href={`${adHref(r.id!)}${keep}`} title={r.name}>{r.name}</Link>
                  {r.status && !ACTIVE.test(r.status) && <span className="muted shrink-0 text-[11px]">{statusWord(r.status)}</span>}
                </div>
                {parentShown && r.parent && <div className="muted truncate text-[11px]" title={r.parent}>{r.parent}</div>}
              </div>
            </div>
          </td>
          <td className="num">{fmt(r.spend, "money")}</td>
          <td className="num">{fmt(r.impressions, "int")}</td>
          <td className={`num ${on("ctr")}`}>{r.impressions ? fmt(rate(r.clicks, r.impressions), "pct") : "–"}</td>
          <td className="num">{r.clicks ? usd(r.spend / r.clicks) : "–"}</td>
          <td className="num">{r.orders.toFixed(1)}</td>
          <td className={`num ${on("cpa")}`}>{r.orders >= 0.05 ? usd(r.spend / r.orders) : "–"}</td>
          <td className={`num ${on("revenue")}`}>{fmt(r.revenue, "money")}</td>
          <td className={`num ${on("roas")}`}>{fmt(rate(r.revenue, r.spend), "ratio")}</td>
          <td className={`num muted ${on("platRoas")}`}>{fmt(rate(r.platValue, r.spend), "ratio")}</td>
        </tr>
      ))}
    </>
  );
}

/** Same shape as the panel while it loads, so Home doesn't jump. */
export function AdsSkeleton({ label }: { label: string }) {
  return (
    <section className="card flush min-w-0" aria-busy="true">
      <div className="panel-head"><h2 className="section">{label}</h2></div>
      <div className="panel-body space-y-3">
        <div className="sk h-16 w-full" />
        {Array.from({ length: 6 }, (_, i) => <div key={i} className="sk h-6 w-full" />)}
      </div>
    </section>
  );
}
