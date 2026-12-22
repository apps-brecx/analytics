import { PageTitle } from "@/components/PageTitle";
import { CellBar, DataTable } from "@/components/ui/DataTable";
import { TableTools } from "@/components/ui/TableTools";
import { MoreRows } from "@/components/ui/MoreRows";
import Link from "next/link";
import { ModelPick } from "@/components/ui/ModelPick";
import { ServerColumns } from "@/components/charts/ServerColumns";
import { BackLink } from "@/components/back/BackLink";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Panel } from "@/components/Panel";
import { TrendChart } from "@/components/TrendChart";
import { Tag } from "@/components/search/Bits";
import { Tile } from "@/components/site/Bits";
import { NameSource } from "@/components/marketing/NameSource";
import { MODEL_LABELS, byModel } from "@/lib/attribution";
import { ownerState } from "@/lib/connect/owner";
import { status as connStatus } from "@/lib/connect/status";
import type { ProviderId } from "@/lib/connect/providers";
import { getFilters, qs } from "@/lib/filters";
import { fmt, fmtCredit } from "@/lib/format";
import { ACTIVE, ROW_CAP, adTable, channelCredits, channelOverview, journeyStats, orderRows, sourceTable, type AdLevel, type AdRow, type OrderRow, type SourceRow } from "@/lib/marketing";
import { pageBySlug, pathOf, sourceHref, type ChannelPage } from "@/lib/marketing-links";
import { adHref, customerHref, dateShort, orderHref, usd } from "@/lib/search";
import { InfoTip } from "@/components/ui/InfoTip";
import { vs } from "@/components/Card";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const rate = (a: number, b: number) => (b ? a / b : 0);
const PER = 1000; // orders sent to the page at a time; MoreRows shows them 50 by 50, so the column filters see them all
const ordinal = (k: number) => `${k}${k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] ?? "th"}`;
/** 0.3 -> "same day", 2.6 -> "3 days" (days from first visit to order). */
const daysWord = (d: number | null, exact = false) => (d == null ? "–" : d < 1 ? "same day" : `${exact ? d.toFixed(1) : Math.round(d)} day${!exact && Math.round(d) === 1 ? "" : "s"}`);
const agoWord = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`);
const statusWord = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, " ") : null);
const PROVIDER: Record<string, ProviderId> = { meta: "meta", google: "google", tiktok: "tiktok" };
const LEVEL_WORDS = (platform?: string): Record<AdLevel, [string, string]> => ({
  campaign: ["Campaigns", "Campaign"], adset: platform === "google" ? ["Ad groups", "Ad group"] : ["Ad sets", "Ad set"], ad: ["Ads", "Ad"],
});
const SOURCE_WORDS: Record<string, [string, string]> = {
  affiliate: ["Partners and creators", "Partner"], email: ["Campaigns and senders", "Campaign"], referral: ["Sites that sent people", "Site"],
  social: ["Where on social", "Site"], search: ["Search engines", "Engine"], ai: ["Assistants", "Assistant"], other_paid: ["Campaigns", "Campaign"],
  shop: ["Source", "Source"], direct: ["Landing pages", "Landing page"],
};

export default async function ChannelPageView({ params, searchParams }: { params: { slug: string }; searchParams: SP }) {
  const page = pageBySlug(params.slug);
  if (!page) notFound();
  const f = await getFilters(searchParams);
  const opts = { range: f.range, channels: f.channels, model: f.model, window: f.window };
  const isAds = page.kind === "ads";
  const level: AdLevel = (["campaign", "adset", "ad"] as AdLevel[]).includes(one(searchParams.level) as AdLevel) ? (one(searchParams.level) as AdLevel) : "campaign";
  const show = one(searchParams.show) === "active" ? "active" : "ran";
  const src = one(searchParams.src), row = one(searchParams.row), rowLevel = (["campaign", "adset", "ad"] as AdLevel[]).includes(one(searchParams.rl) as AdLevel) ? (one(searchParams.rl) as AdLevel) : null;
  const pg = Math.max(1, Number(one(searchParams.page)) || 1);

  const [{ totals: t, series, platformReports }, prev, data, { isOwner, canEdit }, conn] = await Promise.all([
    channelOverview(page, opts), f.compareRange ? channelOverview(page, { ...opts, range: f.compareRange }) : null, channelCredits(page, opts), ownerState(),
    page.platform && PROVIDER[page.platform] ? connStatus(PROVIDER[page.platform]).then((s) => s.state).catch(() => "off") : Promise.resolve(null),
  ]);
  const [ads, sources] = await Promise.all([
    isAds ? adTable(page, level, opts, data, show) : Promise.resolve([] as AdRow[]),
    !isAds ? sourceTable(page, opts, data) : Promise.resolve([] as SourceRow[]),
  ]);
  const hasAdLevel = data.ents.some((e) => e.level === "ad");
  const orders = orderRows(data, { src, level: rowLevel, id: rowLevel ? row : undefined });
  const shown = orders.slice((pg - 1) * PER, pg * PER);
  const keep = qs(f, {});
  const here = (over: Record<string, string | null>) => `/marketing/${page.slug}${qs(f, { level: level === "campaign" ? null : level, show: show === "ran" ? null : show, src, rl: rowLevel, row, ...over })}`;
  const entName = new Map(data.ents.map((e) => [`${e.level}:${e.externalId}`, e]));
  const filterLabel = src ? sources.find((s) => s.key === src)?.label ?? src : rowLevel && row ? (row.startsWith("text:") ? row.slice(5) : entName.get(`${rowLevel}:${row}`)?.name ?? row) : null;
  const roas = rate(t.revenue, t.spend);
  const p = prev?.totals; // the same totals for the comparison dates
  const words = LEVEL_WORDS(page.platform);
  const noAdIds = isAds ? data.credits.filter((c) => !c.adId).reduce((a, c) => a + c.weight, 0) : 0;
  const creditedOrders = data.credits.reduce((a, c) => a + c.weight, 0);
  const jAll = journeyStats([...data.orders.values()]), jList = journeyStats(orders);
  const seenOrders = sources.reduce((a, r) => a + r.seenOrders, 0), seenVisits = sources.reduce((a, r) => a + r.visits, 0);

  return (
    <Shell path="/marketing" sp={searchParams}>
      <BackLink parent={["Marketing", `/marketing${keep}`]} here={page.label} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <PageTitle>{page.label}</PageTitle>
        {conn && <Tag tone={conn === "connected" ? "good" : conn === "problem" ? "bad" : undefined}>{conn === "connected" ? "Connected" : conn === "problem" ? "Connection problem" : "Not connected"}</Tag>}
        <span className="muted ml-auto text-sm">{fmtRange(f.range)} · {MODEL_LABELS[f.model]}, {f.window}-day window</span>
      </div>

      {isAds || t.spend > 0 ? (
        <section className="kpis grid-cols-2 md:grid-cols-4">
          <Tile label="Spend" info="spend" value={fmt(t.spend, "money")} sub={t.clicks ? `${fmt(t.clicks, "int")} clicks, ${usd(rate(t.spend, t.clicks))} each` : t.manualSpend ? "typed in on the Costs page" : undefined} vs={vs(t.spend, p?.spend, "money", { good: "neutral" })} />
          <Tile label="Sales (our model)" info="creditedRevenue" value={fmt(t.revenue, "money")} sub={`${fmtCredit(t.orders)} orders credited`} vs={vs(t.revenue, p?.revenue, "money")} />
          <Tile label="ROAS (our model)" info="roas" value={t.spend ? fmt(roas, "ratio") : "–"} sub="sales credited ÷ spend" vs={t.spend && p?.spend ? vs(roas, rate(p.revenue, p.spend), "ratio") : undefined} />
          <Tile label={`${page.label.replace(/ Ads$/, "")} says`} info="platformClaim" value={platformReports ? fmt(t.platValue, "money") : "–"} sub={platformReports ? `${t.spend ? fmt(rate(t.platValue, t.spend), "ratio") + " ROAS, " : ""}${t.platPurchases.toFixed(0)} purchases${t.platViewValue ? `, ${fmt(t.platViewValue, "money")} from views` : ""}` : "nothing reported for these dates"} vs={platformReports && prev?.platformReports ? vs(t.platValue, p?.platValue, "money", { good: "neutral" }) : undefined} />
          <Tile label="New customers" info="newOrdersCredited" value={fmtCredit(t.newOrders)} sub={`${fmt(t.newRevenue, "money")} of the sales`} vs={vs(t.newOrders, p?.newOrders, (n) => n.toFixed(1))} />
          <Tile label="Cost per new customer" info="costPerNewCustomer" value={t.newOrders >= 0.5 ? usd(t.spend / t.newOrders) : "–"} sub={t.orders ? `${usd(t.spend / t.orders)} per order` : undefined} vs={t.newOrders >= 0.5 && p && p.newOrders >= 0.5 ? vs(t.spend / t.newOrders, p.spend / p.newOrders, usd, { good: "down" }) : undefined} />
          <Tile label="Profit after ads" info="profitAfterAds" value={fmt(t.profit - t.spend, "money")} sub="credited profit − spend" status={t.spend && t.profit - t.spend < 0 ? "bad" : null} statusLabel="Losing money" vs={p ? vs(t.profit - t.spend, p.profit - p.spend, "money") : undefined} />
          <Tile label="Time to order" info="timeToOrder" value={daysWord(jAll.medianDays)} sub={jAll.known ? `median · average ${daysWord(jAll.avgDays, true)}` : "no visits found"} />
        </section>
      ) : (
        <section className="kpis grid-cols-2 md:grid-cols-4">
          <Tile label="Visits" info="visits" value={fmt(t.visits, "int")} sub="our tracking, people only" vs={vs(t.visits, p?.visits, "int")} />
          <Tile label="Sales (our model)" info="creditedRevenue" value={fmt(t.revenue, "money")} sub={`${fmtCredit(t.orders)} orders credited`} vs={vs(t.revenue, p?.revenue, "money")} />
          <Tile label="New customers" info="newOrdersCredited" value={fmtCredit(t.newOrders)} sub={`${fmt(t.newRevenue, "money")} of the sales`} vs={vs(t.newOrders, p?.newOrders, (n) => n.toFixed(1))} />
          <Tile label="Orders per visit" info="ordersPerVisit" value={seenVisits ? fmt(rate(seenOrders, seenVisits), "pct") : "–"} sub="only visits and orders our tracking saw" />
          <Tile label="Average order credited" info="avgOrderCredited" value={t.orders ? usd(t.revenue / t.orders) : "–"} vs={t.orders && p?.orders ? vs(t.revenue / t.orders, p.revenue / p.orders, usd) : undefined} />
          <Tile label="Time to order" info="timeToOrder" value={daysWord(jAll.medianDays)} sub={jAll.known ? `median · average ${daysWord(jAll.avgDays, true)}` : "no visits found"} />
          {page.kind === "email" ? <Tile label="Klaviyo says" info="klaviyoClaim" value={platformReports ? fmt(t.platValue, "money") : "–"} sub={platformReports ? `${fmt(t.emailRecipients, "int")} sent, ${t.platPurchases.toFixed(0)} orders` : "Klaviyo sent nothing in these dates"} vs={platformReports && prev?.platformReports ? vs(t.platValue, p?.platValue, "money", { good: "neutral" }) : undefined} />
            : <Tile label="Profit credited" info="creditedProfit" value={fmt(t.profit, "money")} sub="after COGS, shipping, fees" vs={vs(t.profit, p?.profit, "money")} />}
        </section>
      )}

      <Panel title="By day" info="byDay" pad>
        <TrendChart data={series} series={isAds || t.spend ? [{ key: "spend", label: "Spend", color: "var(--series-2)" }, { key: "revenue", label: "Sales (our model)", color: "var(--series-1)" }] : [{ key: "revenue", label: "Sales (our model)", color: "var(--series-1)" }]} height={220} />
      </Panel>

      {isAds ? (
        <Panel title={words[level][0]} right={<>
          <div className="seg" role="tablist">{(["campaign", "adset", ...(hasAdLevel ? ["ad"] : [])] as AdLevel[]).map((l) => <Link prefetch={false} key={l} href={here({ level: l === "campaign" ? null : l, page: null })} className={l === level ? "on" : ""}>{words[l][0]}</Link>)}</div>
          <div className="seg">{(["ran", "active"] as const).map((s) => <Link prefetch={false} key={s} href={here({ show: s === "ran" ? null : s, page: null })} className={s === show ? "on" : ""}>{s === "ran" ? "Ran in these dates" : "Active now"}</Link>)}</div>
          {ads.length > 0 && <TableTools table="ads-level" name={`${page.label} ${words[level][0]}`} cols={adCols(words[level][1], level !== "campaign", page.label.replace(/ Ads$/, ""))} off={["Impressions", "Clicks", "CPC", `${page.label.replace(/ Ads$/, "")} ROAS`]} />}
          <ModelPick value={f.model} />
        </>}>
          <AdTableView rows={ads} level={level} words={words} keep={keep} rowHref={(r) => here({ rl: level, row: r.key, src: null, page: null }) + "#orders"} showParent={level !== "campaign"} platform={page.label.replace(/ Ads$/, "")} />
        </Panel>
      ) : (
        <Panel title={SOURCE_WORDS[page.kind]?.[0] ?? "Sources"} right={<>{page.kind === "affiliate" && <span>Impact only puts a partner number in its links. Name a partner once and it shows everywhere.</span>}<ModelPick value={f.model} /></>}>
          <SourceTableView rows={sources} kind={page.kind} channel={page.channel} keep={keep} on={src} canEdit={canEdit} />
        </Panel>
      )}

      <Panel id="orders" title={<>Orders credited to {page.label}{filterLabel && <> from <b>{filterLabel}</b></>}</>} right={<>
        {filterLabel && <Link href={here({ src: null, rl: null, row: null, page: null }) + "#orders"} className="rec-link">Show all</Link>}
        <span>{fmt(orders.length, "int")} orders</span>
        <ModelPick value={f.model} />
      </>}>
        {jList.known > 0 && (
          <p className="panel-body muted text-xs" title="From each order's first known visit (our tracking or Shopify's record, whichever is earlier; for a returning customer, since their previous order) to the order">
            <b className="text-[var(--text)]">Time to order:</b> median {daysWord(jList.medianDays)}, average {daysWord(jList.avgDays, true)}
            {jList.medianVisits != null && <>{" · "}median {fmt(jList.medianVisits, "int")} visit{jList.medianVisits === 1 ? "" : "s"} before buying (average {jList.avgVisits!.toFixed(1)})</>}
            {jList.known < jList.orders && <>{" · "}{fmt(jList.orders - jList.known, "int")} orders with no visit found</>}
          </p>
        )}
        {jList.known > 0 && (
          <div className="panel-body max-w-xl pt-0">
            <ServerColumns ariaLabel="Time from first visit to order" height={90} format="share" total={jList.known}
              items={jList.buckets.map((b) => ({ key: b.label, label: b.label, value: b.n, tip: [`${fmt(b.n, "int")} orders · ${Math.round((b.n / jList.known) * 100)}%`] }))} />
          </div>
        )}
        {isOwner ? <MoreRows><OrdersView rows={shown} page={page} keep={keep} entName={entName} /></MoreRows> : <p className="panel-body muted text-sm"><Link href="/signin" className="rec-link">Sign in</Link> to see single orders and customers.</p>}
        {isOwner && orders.length > PER && (
          <div className="panel-body flex items-center gap-3 text-sm">
            {pg > 1 && <Link prefetch={false} className="rec-link" href={here({ page: String(pg - 1) }) + "#orders"}>Newer</Link>}
            <span className="muted">{(pg - 1) * PER + 1}–{Math.min(pg * PER, orders.length)} of {fmt(orders.length, "int")}</span>
            {pg * PER < orders.length && <Link prefetch={false} className="rec-link" href={here({ page: String(pg + 1) }) + "#orders"}>Older</Link>}
          </div>
        )}
      </Panel>

      <section className="card p-4 text-xs muted space-y-1">
        <p>Sales (our model) = the share of each order {byModel(f.model)} gives {page.label}, so every order counts once across all channels. Change the model at the top. &quot;{page.label.replace(/ Ads$/, "")} says&quot; is the platform&apos;s own count, which includes people who only saw an ad and overlaps with other platforms.</p>
        <p>Each order shows the latest {page.label} visit before it (our tracking first, Shopify&apos;s visit record when our tracking missed it).{isAds && creditedOrders > 0 && noAdIds / creditedOrders > 0.3 ? ` ${fmt(noAdIds / creditedOrders, "pct")} of these orders came through links that don't say which ad was clicked; adding the ad id to the ads' link tags (for Meta: ad_id={{ad.id}}&adset_id={{adset.id}}) would fix that from now on.` : ""}</p>
        {data.capped && <p>Very many orders in these dates: the tables use the first {fmt(ROW_CAP, "int")} credits. The headline numbers above cover all of them.</p>}
      </section>
    </Shell>
  );
}

const adCols = (name: string, parent: boolean, platform: string) => [name, ...(parent ? ["Campaign"] : []), "Status", "Spend", "Impressions", "Clicks", "CTR", "CPC", "Orders", "New customers", "Cost per new customer", "Sales", "ROAS", `${platform} says`, `${platform} ROAS`];

function AdTableView({ rows, level, words, keep, rowHref, showParent, platform }: { rows: AdRow[]; level: AdLevel; words: Record<AdLevel, [string, string]>; keep: string; rowHref: (r: AdRow) => string; showParent: boolean; platform: string }) {
  if (!rows.length) return <p className="panel-body muted text-sm">Nothing for these dates.</p>;
  const tot = rows.reduce((s, r) => ({ spend: s.spend + r.spend, revenue: s.revenue + r.revenue, orders: s.orders + r.orders, newOrders: s.newOrders + r.newOrders, platValue: s.platValue + r.platValue, clicks: s.clicks + r.clicks, impressions: s.impressions + r.impressions }), { spend: 0, revenue: 0, orders: 0, newOrders: 0, platValue: 0, clicks: 0, impressions: 0 }), most = Math.max(0, ...rows.map((r) => r.revenue));
  return (
    <DataTable className="wide" id="ads-level">
      <thead><tr>
        <th>{words[level][1]}</th>{showParent && <th>Campaign</th>}<th>Status</th>
        <th className="num">Spend<InfoTip term="spend" /></th><th className="num">Impressions<InfoTip label="Impressions" text="How many times the ads were shown, as the platform reports it." /></th><th className="num">Clicks<InfoTip term="clicks" /></th><th className="num">CTR<InfoTip term="ctr" /></th><th className="num">CPC<InfoTip term="cpc" /></th>
        <th className="num">Orders<InfoTip term="creditedOrders" /></th><th className="num">New customers<InfoTip term="newOrdersCredited" /></th><th className="num">Cost per new customer<InfoTip term="costPerNewCustomer" /></th>
        <th className="num">Sales<InfoTip term="creditedRevenue" /></th><th className="num">ROAS<InfoTip term="roas" /></th><th className="num">{platform} says<InfoTip term="platformClaim" /></th><th className="num">{platform} ROAS<InfoTip term="platformRoas" /></th>
      </tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="max-w-[22rem]">
              <div className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {r.thumbnail && <img src={r.thumbnail} alt="" width={24} height={24} className="h-6 w-6 shrink-0 rounded border border-[var(--border)] object-cover" />}
                <span className="truncate">{r.id ? <Link className="rec-link" href={`${adHref(r.id)}${keep}`}>{r.name}</Link> : <span title={r.note}>{r.name}</span>}</span>
              </div>
            </td>
            {showParent && <td className="max-w-[14rem] truncate">{r.parentId ? <Link className="rec-link" href={`${adHref(r.parentId)}${keep}`}>{r.parent}</Link> : <span className="muted">–</span>}</td>}
            <td>{r.status ? <span className={ACTIVE.test(r.status) ? "" : "muted"}>{statusWord(r.status)}</span> : <span className="muted">–</span>}</td>
            <td className="num">{fmt(r.spend, "money")}</td>
            <td className="num">{fmt(r.impressions, "int")}</td>
            <td className="num">{fmt(r.clicks, "int")}</td>
            <td className="num">{r.impressions ? fmt(rate(r.clicks, r.impressions), "pct") : "–"}</td>
            <td className="num">{r.clicks ? usd(r.spend / r.clicks) : "–"}</td>
            <td className="num">{r.orders ? <Link className="rec-link" href={rowHref(r)}>{fmtCredit(r.orders)}</Link> : "0"}</td>
            <td className="num">{fmtCredit(r.newOrders)}</td>
            <td className="num">{r.newOrders >= 0.5 && r.spend ? usd(r.spend / r.newOrders) : "–"}</td>
            <td className="num">{fmt(r.revenue, "money")}<CellBar value={r.revenue} max={most} /></td>
            <td className="num">{r.spend ? fmt(rate(r.revenue, r.spend), "ratio") : "–"}</td>
            <td className="num">{fmt(r.platValue, "money")}</td>
            <td className="num">{r.spend ? fmt(rate(r.platValue, r.spend), "ratio") : "–"}</td>
          </tr>
        ))}
        <tr className="font-medium">
          <td>Total</td>{showParent && <td />}<td />
          <td className="num">{fmt(tot.spend, "money")}</td><td className="num">{fmt(tot.impressions, "int")}</td><td className="num">{fmt(tot.clicks, "int")}</td>
          <td className="num">{tot.impressions ? fmt(rate(tot.clicks, tot.impressions), "pct") : "–"}</td><td className="num">{tot.clicks ? usd(tot.spend / tot.clicks) : "–"}</td>
          <td className="num">{fmtCredit(tot.orders)}</td><td className="num">{fmtCredit(tot.newOrders)}</td><td className="num">{tot.newOrders && tot.spend ? usd(tot.spend / tot.newOrders) : "–"}</td>
          <td className="num">{fmt(tot.revenue, "money")}</td><td className="num">{tot.spend ? fmt(rate(tot.revenue, tot.spend), "ratio") : "–"}</td>
          <td className="num">{fmt(tot.platValue, "money")}</td><td className="num">{tot.spend ? fmt(rate(tot.platValue, tot.spend), "ratio") : "–"}</td>
        </tr>
      </tbody>
    </DataTable>
  );
}

function SourceTableView({ rows, kind, channel, keep, on, canEdit }: { rows: SourceRow[]; kind: string; channel: string; keep: string; on: string | null; canEdit: boolean }) {
  if (!rows.length) return <p className="panel-body muted text-sm">Nothing for these dates.</p>;
  const grouped = rows.some((r) => r.group), most = Math.max(0, ...rows.map((r) => r.revenue));
  return (
    <DataTable className="wide tall-heads">
      <thead><tr>
        <th>{SOURCE_WORDS[kind]?.[1] ?? "Source"}</th>{grouped && <th>{kind === "email" ? "Sent with" : "Network"}</th>}
        {kind !== "direct" && <th className="num">Visits<InfoTip term="visits" /></th>}<th className="num">Orders<InfoTip term="creditedOrders" /></th><th className="num">New customers<InfoTip term="newOrdersCredited" /></th><th className="num">Sales<InfoTip term="creditedRevenue" /></th>
        {kind !== "direct" && <th className="num">Orders per visit<InfoTip term="ordersPerVisit" /></th>}<th className="num">Time to order<InfoTip term="timeToOrder" /></th><th className="num">Profit credited<InfoTip term="creditedProfit" /></th><th>Discount codes used</th>
      </tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className={r.key === on ? "bg-[var(--surface-2)]" : undefined}>
            <td className="max-w-[22rem]">
              <div className="flex flex-wrap items-center gap-x-2">
                {r.orders > 0 ? <Link className="rec-link truncate" href={`${sourceHref(channel, r.key, keep)}#orders`}>{r.label}</Link> : <span className="truncate">{r.label}</span>}
                {kind === "affiliate" && /^impact:\d+$/.test(r.key) && canEdit && <NameSource k={r.key} current={r.label} />}
              </div>
              {r.note && <div className="muted text-xs">{r.note}</div>}
            </td>
            {grouped && <td>{r.group ?? ""}</td>}
            {kind !== "direct" && <td className="num">{fmt(r.visits, "int")}</td>}
            <td className="num">{fmtCredit(r.orders)}</td>
            <td className="num">{fmtCredit(r.newOrders)}</td>
            <td className="num">{fmt(r.revenue, "money")}<CellBar value={r.revenue} max={most} /></td>
            {kind !== "direct" && <td className="num" title="Orders whose visit our tracking saw ÷ visits our tracking saw">{r.visits ? fmt(rate(r.seenOrders, r.visits), "pct") : "–"}</td>}
            <td className="num whitespace-nowrap">{daysWord(r.medianDays)}</td>
            <td className="num">{fmt(r.profit, "money")}</td>
            <td className="text-xs">{r.codes.map(([c, k]) => `${c}${k > 1 ? ` ×${k}` : ""}`).join(", ") || <span className="muted">none</span>}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function OrdersView({ rows, page, keep, entName }: { rows: OrderRow[]; page: ChannelPage; keep: string; entName: Map<string, { id: string; name: string; thumbnail: string | null }> }) {
  if (!rows.length) return <p className="panel-body muted text-sm">No orders credited for these dates.</p>;
  const ent = (level: string, id: string | null) => (id ? entName.get(`${level}:${id}`) : undefined);
  return (
    <DataTable className="wide">
      <thead><tr>
        <th>Order</th><th>Date</th><th>Customer</th><th className="num">Order net sales</th><th className="num">Credit<InfoTip label="Credit" text="The share of this order the model picked at the top gives this channel." /></th>
        <th>{page.kind === "ads" ? "Campaign › ad set › ad" : "Came from"}</th><th>Visits before the order</th><th>Codes</th>
      </tr></thead>
      <tbody>
        {rows.map((o) => {
          const c = ent("campaign", o.campaignId), s = ent("adset", o.adsetId), a = ent("ad", o.adId);
          const lag = o.visit ? (+o.processedAt - +o.visit.at) / 3_600_000 : null;
          return (
            <tr key={o.id}>
              <td><Link className="rec-link" href={orderHref(o.id)}>{o.name}</Link></td>
              <td className="whitespace-nowrap">{dateShort(o.processedAt)}</td>
              <td className="max-w-[12rem] truncate">
                {o.customerId ? <Link className="rec-link" href={customerHref(o.customerId)}>{o.customerName || "Customer"}</Link> : <span className="muted">Guest</span>}
                <span className="muted block text-xs">{o.orderIndex && o.customerOrders ? (o.customerOrders === 1 ? "1st order" : `${ordinal(o.orderIndex)} of ${o.customerOrders} orders`) : o.isFirstOrder ? "1st order" : "Returning"}</span>
              </td>
              <td className="num">{usd(o.net)}</td>
              <td className="num" title={`${fmt(o.weight, "pct")} of the order${o.touches > 1 ? `, from ${o.touches} clicks` : ""}`}>{usd(o.revenue)}{o.weight < 0.999 && <span className="muted block text-xs">{fmt(o.weight, "pct")}</span>}</td>
              <td className="max-w-[24rem]">
                {page.kind === "ads" ? (
                  <span className="flex flex-wrap items-center gap-x-1 text-xs">
                    {c ? <Link className="rec-link" href={`${adHref(c.id)}${keep}`}>{c.name}</Link> : <span className="muted">{o.campaignText?.replace(/\+/g, " ") ?? "campaign not in link"}</span>}
                    {(s || o.adsetId) && <><span className="muted">›</span>{s ? <Link className="rec-link" href={`${adHref(s.id)}${keep}`}>{s.name}</Link> : <span className="muted">{o.adsetId}</span>}</>}
                    {(a || o.adId) && <><span className="muted">›</span>{a ? <Link className="rec-link" href={`${adHref(a.id)}${keep}`}>{a.name}</Link> : <span className="muted">ad {o.adId}</span>}</>}
                  </span>
                ) : (
                  <span className="text-xs">
                    <Link className="rec-link" href={`${sourceHref(page.channel, o.source.key, keep)}#orders`}>{o.source.label}</Link>
                    {o.source.group && page.kind !== "affiliate" && <span className="muted"> · {o.source.group}</span>}
                    {o.source.note && page.kind === "affiliate" && <span className="muted block">{o.source.note}</span>}
                  </span>
                )}
              </td>
              <td className="text-xs">
                {o.visit ? <>
                  <span className="whitespace-nowrap">{agoWord(lag ?? 0)} before</span>
                  <span className="muted block max-w-[14rem] truncate" title={o.visit.url ?? undefined}>{pathOf(o.visit.url) ?? "/"}{o.visit.from === "shopify" ? " (Shopify's record)" : ""}</span>
                </> : <span className="muted">not found</span>}
                {o.firstVisitAt && (o.visitsBefore ?? 0) > 1 && (
                  <span className="muted block whitespace-nowrap">First visit {agoWord((+o.processedAt - +o.firstVisitAt) / 3_600_000)} before · {o.visitsBefore} visits</span>
                )}
              </td>
              <td className="text-xs">{o.codes.join(", ") || <span className="muted">–</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </DataTable>
  );
}
