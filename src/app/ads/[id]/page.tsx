import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import { safeDecode } from "@/lib/clean";
import { ModelPick } from "@/components/ui/ModelPick";
import { vs } from "@/components/Card";
import Link from "next/link";
import { BackLink } from "@/components/back/BackLink";
import { AddToList } from "@/components/lists/AddToList";
import { channelHref } from "@/lib/marketing-links";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { TrendChart } from "@/components/TrendChart";
import { Crumbs, Tag } from "@/components/search/Bits";
import { Tile } from "@/components/site/Bits";
import { MODEL_LABELS } from "@/lib/attribution";
import { ownerState } from "@/lib/connect/owner";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { adDetail } from "@/lib/records";
import { adHref, dateShort, orderHref, usd } from "@/lib/search";
import { InfoTip } from "@/components/ui/InfoTip";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const PLATFORM: Record<string, string> = { meta: "Meta", google: "Google Ads", tiktok: "TikTok" };
const LEVEL: Record<string, string> = { campaign: "Campaign", adset: "Ad set", ad: "Ad" };
const CHILD: Record<string, string> = { adset: "Ad sets", ad: "Ads" };
const rate = (a: number, b: number) => (b ? a / b : 0);
const statusWord = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, " ") : null);

export default async function AdPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const f = await getFilters(searchParams);
  const id = safeDecode(params.id);
  const valid = /^[a-z]+:(campaign|adset|ad):[A-Za-z0-9_.-]{1,80}$/.test(id);
  const [d, prev, { isOwner }] = await Promise.all([valid ? adDetail(id, f.range, f.channels, f.model, f.window) : null, valid && f.compareRange ? adDetail(id, f.compareRange, f.channels, f.model, f.window) : null, ownerState()]);
  if (!d) notFound();
  const { ent: e, totals: t } = d;
  const p = prev?.totals; // the same totals for the comparison dates
  const keep = qs(f, {});
  const roas = rate(t.revenue, t.spend), platRoas = rate(t.platValue, t.spend);
  const st = statusWord(e.status);

  const platformName = PLATFORM[e.platform] ? `${PLATFORM[e.platform]}${e.platform === "google" ? "" : " Ads"}` : e.platform;
  return (
    <Shell path="/creative" sp={searchParams}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <BackLink parent={d.parents.length ? [d.parents[d.parents.length - 1].name, `${adHref(d.parents[d.parents.length - 1].id)}${keep}`] : [platformName, channelHref(e.platform, keep) ?? `/marketing${keep}`]} here={e.name} />
        {d.parents.length > 0 && <Crumbs items={[[platformName, channelHref(e.platform, keep)], ...d.parents.map((p) => [p.name, `${adHref(p.id)}${keep}`] as [string, string])]} />}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {e.thumbnail && <img src={e.thumbnail} alt="" width={44} height={44} className="h-11 w-11 rounded-md border border-[var(--border)] object-cover" />}
        <PageTitle>{e.name}</PageTitle>
        <Tag>{PLATFORM[e.platform] ?? e.platform} {LEVEL[e.level]?.toLowerCase()}</Tag>
        {st && <Tag tone={/^(active|enabled|enable)$/i.test(e.status ?? "") ? "good" : undefined}>{st}</Tag>}
        {e.format && <Tag>{e.format}</Tag>}
        <span className="muted ml-auto text-sm">{fmtRange(f.range)} · {MODEL_LABELS[f.model]}, {f.window}-day window</span>
        <AddToList kind="ad" id={e.id} small />
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Spend" info="spend" value={fmt(t.spend, "money")} sub={t.clicks ? `${fmt(t.clicks, "int")} clicks, ${usd(rate(t.spend, t.clicks))} each` : undefined} vs={vs(t.spend, p?.spend, "money", { good: "neutral" })} />
        <Tile label="Sales credited (our model)" info="creditedRevenue" value={fmt(t.revenue, "money")} sub={`${t.orders.toFixed(1)} orders, ${t.newOrders.toFixed(1)} from new customers`} vs={vs(t.revenue, p?.revenue, "money")} />
        <Tile label="ROAS (our model)" info="roas" value={t.spend ? fmt(roas, "ratio") : "–"} sub="sales credited ÷ spend" vs={t.spend && p?.spend ? vs(roas, rate(p.revenue, p.spend), "ratio") : undefined} />
        <Tile label="Profit after ads" info="profitAfterAds" value={fmt(t.profit - t.spend, "money")} sub={`${fmt(t.profit, "money")} credited profit − spend`} status={t.spend && t.profit - t.spend < 0 ? "bad" : null} statusLabel="Losing money" vs={p ? vs(t.profit - t.spend, p.profit - p.spend, "money") : undefined} />
        <Tile label="Cost per order" info="cpa" value={t.orders ? usd(t.spend / t.orders) : "–"} sub={t.newOrders ? `${usd(t.spend / t.newOrders)} per new customer` : undefined} vs={t.orders && p?.orders ? vs(t.spend / t.orders, p.spend / p.orders, usd, { good: "down" }) : undefined} />
        <Tile label={`${PLATFORM[e.platform] ?? "Platform"} claims`} info="platformClaim" value={fmt(t.platValue, "money")} sub={t.spend ? `${fmt(platRoas, "ratio")} ROAS, ${t.platPurchases.toFixed(0)} purchases` : undefined} vs={vs(t.platValue, p?.platValue, "money", { good: "neutral" })} />
      </section>

      <section className="card p-4">
        <h2 className="section mb-2">Spend and credited sales by day<InfoTip term="byDay" /></h2>
        <TrendChart data={d.series} series={[{ key: "spend", label: "Spend", color: "var(--series-2)" }, { key: "revenue", label: "Sales credited", color: "var(--series-1)" }]} height={230} />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {d.childLevel && (
            <section className="card overflow-x-auto p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="section">{CHILD[d.childLevel]} in this {LEVEL[e.level].toLowerCase()}</h2><ModelPick value={f.model} /></div>
              <DataTable>
                <thead><tr><th>Name</th><th className="num">Spend<InfoTip term="spend" /></th><th className="num">Clicks<InfoTip term="clicks" /></th><th className="num">Orders credited<InfoTip term="creditedOrders" /></th><th className="num">Sales credited<InfoTip term="creditedRevenue" /></th><th className="num">ROAS<InfoTip term="roas" /></th><th className="num">ROAS (platform says)<InfoTip term="platformRoas" /></th></tr></thead>
                <tbody>
                  {d.children.map((c) => (
                    <tr key={c.name + (c.id ?? "")}>
                      <td className="max-w-[20rem] truncate">{c.id ? <Link className="rec-link" href={`${adHref(c.id)}${keep}`}>{c.name}</Link> : c.name}{c.status && !/^(active|enabled|enable)$/i.test(c.status) && <span className="muted ml-2 text-xs">{statusWord(c.status)}</span>}</td>
                      <td className="num">{fmt(c.spend, "money")}</td>
                      <td className="num">{fmt(c.clicks, "int")}</td>
                      <td className="num">{c.orders.toFixed(1)}</td>
                      <td className="num">{fmt(c.revenue, "money")}</td>
                      <td className="num">{c.spend ? fmt(rate(c.revenue, c.spend), "ratio") : "–"}</td>
                      <td className="num">{c.spend ? fmt(rate(c.platValue, c.spend), "ratio") : "–"}</td>
                    </tr>
                  ))}
                  {!d.children.length && <tr><td colSpan={7} className="muted">No spend or credited orders for these dates.</td></tr>}
                </tbody>
              </DataTable>
            </section>
          )}

          <section className="card overflow-x-auto p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="section">Orders credited to it</h2><ModelPick value={f.model} /></div>
            {isOwner ? (
              <DataTable>
                <thead><tr><th>Order</th><th>Date</th><th>Sales channel</th><th>Customer</th><th className="num">Order net sales</th><th className="num">Share</th><th className="num">Credited</th></tr></thead>
                <tbody>
                  {d.orders.map((o) => (
                    <tr key={o.id}><td><Link className="rec-link" href={orderHref(o.id)}>{o.name}</Link></td><td>{dateShort(o.processedAt)}</td><td>{o.channelName}</td><td>{o.isFirstOrder ? "New" : "Returning"}</td><td className="num">{usd(o.net)}</td><td className="num">{fmt(o.weight, "pct")}</td><td className="num">{usd(o.revenue)}</td></tr>
                  ))}
                  {!d.orders.length && <tr><td colSpan={7} className="muted">No orders credited for these dates.</td></tr>}
                </tbody>
              </DataTable>
            ) : <p className="muted text-sm"><Link href="/signin" className="rec-link">Sign in</Link> to see single orders here.</p>}
            {isOwner && d.orders.length >= 25 && <p className="muted mt-2 text-xs">Showing the latest 25.</p>}
          </section>
        </div>

        <div className="space-y-6">
          <section className="card p-4">
            <h2 className="section mb-2">Delivery</h2>
            <dl className="rec-facts">
              <div><dt>Impressions</dt><dd>{fmt(t.impressions, "int")}</dd></div>
              <div><dt>Link clicks</dt><dd>{fmt(t.clicks, "int")}</dd></div>
              <div><dt>Click-through rate</dt><dd>{t.impressions ? fmt(rate(t.clicks, t.impressions), "pct") : "–"}</dd></div>
              <div><dt>Cost per 1,000 views</dt><dd>{t.impressions ? usd(t.spend / (t.impressions / 1000)) : "–"}</dd></div>
              <div><dt>Orders per click</dt><dd>{t.clicks ? fmt(rate(t.orders, t.clicks), "pct") : "–"}</dd></div>
            </dl>
          </section>
          <section className="card p-4">
            <h2 className="section mb-2">How this record is linked</h2>
            <dl className="rec-facts">
              <div><dt>{PLATFORM[e.platform] ?? e.platform} {LEVEL[e.level].toLowerCase()} id</dt><dd className="rec-id">{e.externalId}</dd></div>
              {d.account && <div><dt>Ad account</dt><dd>{d.account}</dd></div>}
              {e.objective && <div><dt>Objective</dt><dd>{statusWord(e.objective)}</dd></div>}
              {e.createdTime && <div><dt>Created</dt><dd>{dateShort(e.createdTime)}</dd></div>}
              {e.landingUrl && <div><dt>Sends people to</dt><dd className="rec-id" title={e.landingUrl}>{e.landingUrl.replace(/^https?:\/\/[^/]+/, "").slice(0, 40) || "/"}</dd></div>}
            </dl>
            <p className="muted mt-2 text-xs">Spend comes from {PLATFORM[e.platform] ?? "the platform"} by this id. Orders are credited when a visit before the order carried this id in its ad link.</p>
          </section>
        </div>
      </div>
    </Shell>
  );
}
