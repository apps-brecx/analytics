import { PageTitle } from "@/components/PageTitle";
import { TableNote } from "@/components/ui/DataTable";
import { TableTools } from "@/components/ui/TableTools";
import Link from "next/link";
import { ModelPick } from "@/components/ui/ModelPick";
import { CHANNEL_TABS, PageTabs } from "@/components/ui/PageTabs";
import { CHANNEL_COLS_OFF, ChannelTable, channelCols, channelTableId, type ChannelRow } from "@/components/marketing/ChannelTable";
import { Shell } from "@/components/Shell";
import { Panel } from "@/components/Panel";
import { Stat } from "@/components/Stat";
import { vs } from "@/components/Card";
import { MODEL_LABELS, OVERLAPPING_MODELS, modelTitle } from "@/lib/attribution";
import { attributionTable, channelPlatform, LEVELS, PARTIAL_CLAIM, type Level } from "@/lib/attribution-report";
import { channelLabel } from "@/lib/channels";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { visitsByChannel } from "@/lib/marketing";
import { fmtRange } from "@/lib/days";
import type { Range } from "@/lib/tz";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const LEVEL_LABEL: Record<Level, string> = { channel: "Channels", campaign: "Campaigns", adset: "Ad sets", ad: "Ads" };

export default async function Channels({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const asked = one(searchParams.channel);
  const platform = asked ? channelPlatform(asked) : null;
  const channel = platform ? asked : null; // only ad platforms split into campaigns, ad sets and ads
  const level: Level = platform && LEVELS.includes(one(searchParams.level) as Level) ? (one(searchParams.level) as Level) : "channel";
  /** One row per channel (credit, spend and the platform's own claim), with its visits; or one channel's campaigns, ad sets or ads. */
  const read = async (range: Range): Promise<ChannelRow[]> => {
    const [rows, visits] = await Promise.all([
      attributionTable({ range, channels: f.channels, model: f.model, window: f.window, level, channel }),
      level === "channel" ? visitsByChannel(range) : new Map<string, number>(),
    ]);
    if (level !== "channel") return rows;
    // A channel that only sent visits still gets its row.
    const only = [...visits.keys()].filter((c) => !rows.some((r) => r.channel === c));
    return [...rows, ...only.map((c) => ({ key: c, name: c, channel: c, platform: channelPlatform(c), spend: 0, impressions: 0, clicks: 0, platPurchases: 0, platValue: 0, orders: 0, newOrders: 0, revenue: 0, newRevenue: 0, profit: 0 }))]
      .map((r) => ({ ...r, visits: visits.get(r.channel) ?? 0 }));
  };
  const [rows, prevRows] = await Promise.all([read(f.range), f.compareRange ? read(f.compareRange) : null]);
  const total = (list: typeof rows) => list.reduce((s, r) => ({ spend: s.spend + r.spend, revenue: s.revenue + r.revenue, orders: s.orders + r.orders, newOrders: s.newOrders + r.newOrders, profit: s.profit + r.profit, platValue: s.platValue + r.platValue }), { spend: 0, revenue: 0, orders: 0, newOrders: 0, profit: 0, platValue: 0 });
  const tot = total(rows);
  const was = prevRows ? total(prevRows) : null; // the same totals for the comparison dates
  // "Platforms claim" adds up the ad platforms' own numbers and sets them against what we credit to
  // the SAME channels (not every channel's sales, which made Meta + Google look like they under-claim).
  // Klaviyo's email number is left out: it covers only Klaviyo-sent emails (see PARTIAL_CLAIM).
  const adClaim = (list: typeof rows) => {
    const r = list.filter((x) => x.platValue && !PARTIAL_CLAIM[x.channel]);
    return { value: r.reduce((s, x) => s + x.platValue, 0), credited: r.reduce((s, x) => s + x.revenue, 0), names: r.map((x) => channelLabel(x.channel)) };
  };
  const claim = adClaim(rows), wasClaim = prevRows ? adClaim(prevRows) : null;
  const link = (over: Record<string, string | null>) => `/marketing${qs(f, { channel, level: level === "channel" ? null : level, ...over })}`;
  const title = level === "channel" ? "Every marketing channel" : `${channelLabel(channel!)} by ${level === "adset" ? "ad set" : level}`;

  return (
    <Shell path="/marketing" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Channels &amp; attribution</PageTitle>
        <span className="muted text-sm">{modelTitle(f.model)} · {f.window}-day click window · {fmtRange(f.range)}</span>
      </div>
      <PageTabs f={f} active="/marketing" tabs={CHANNEL_TABS} label="Channels and attribution" />

      {platform && <nav className="flex flex-wrap items-center gap-2 text-sm" aria-label="Level">
          <span className="seg">
          <Link prefetch={false} href={link({ channel: null, level: null })} className={level === "channel" ? "on" : ""} aria-current={level === "channel" ? "true" : undefined}>All channels</Link>
          {platform && (["campaign", "adset", "ad"] as Level[]).map((l) => (
            <Link prefetch={false} key={l} href={link({ level: l })} className={level === l ? "on" : ""} aria-current={level === l ? "true" : undefined}>{channelLabel(channel!)}: {LEVEL_LABEL[l]}</Link>
          ))}
          </span>
        </nav>}

      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Stat label="Spend" v={fmt(tot.spend, "money")} info="attrSpend" vs={vs(tot.spend, was?.spend, "money", { good: "neutral" })} />
        <Stat label="Sales credited" v={fmt(tot.revenue, "money")} info="attrRevenue" vs={vs(tot.revenue, was?.revenue, "money")} />
        <Stat label="Blended ROAS" v={tot.spend ? fmt(tot.revenue / tot.spend, "ratio") : "–"} info="blendedRoas" vs={tot.spend && was?.spend ? vs(tot.revenue / tot.spend, was.revenue / was.spend, "ratio") : undefined} />
        <Stat label="Orders credited" v={fmt(tot.orders, "int")} info="creditedOrders" vs={vs(tot.orders, was?.orders, "int")} />
        <Stat label="Platforms say" v={claim.value ? fmt(claim.value, "money") : "–"} hint={claim.value && claim.credited ? `${fmt(claim.value / claim.credited, "ratio")} our ${fmt(claim.credited, "money")} for ${claim.names.join(" + ")}` : undefined} info="platformsClaim" vs={claim.value ? vs(claim.value, wasClaim?.value, "money", { good: "neutral" }) : undefined} />
      </section>

      <Panel title={<>{title}<span className="muted ml-2 font-normal">{fmt(rows.length, "int")}</span></>} infoText="Each channel's spend, visits and the share of real orders the model picked gives it. Orders and new customers can be fractions: an order shared by two channels counts half for each."
        right={<>{rows.length > 0 && <TableTools key={level} table={channelTableId(level)} name={title} cols={channelCols(level)} off={CHANNEL_COLS_OFF} change={prevRows ? "on" : undefined} />}<ModelPick value={f.model} /></>}>
        <ChannelTable rows={rows} prev={prevRows} level={level} keep={qs(f)} drill={(r) => (level === "channel" && r.platform ? link({ channel: r.channel, level: "campaign" }) : null)} />
        <TableNote>
          Click a channel for its campaigns, partners and every order it brought in.{" "}
          {OVERLAPPING_MODELS.includes(f.model)
            ? <><b>{MODEL_LABELS[f.model]}</b> gives the whole order to every channel the customer clicked, like the ad platforms do, so one order can count for several channels and the totals are more than real sales. Pick another model for numbers that add up to real sales. </>
            : <>Sales are split so every order counts once: the column adds up to real net sales. </>}
          &quot;Platform says&quot; is what Meta, Google or TikTok say they drove, and they overlap. Email shows Klaviyo&apos;s number, which only counts Klaviyo emails.
          Profit after ads = credited sales minus product cost, shipping, fees and the spend.
        </TableNote>
      </Panel>
    </Shell>
  );
}
