import { PageTitle } from "@/components/PageTitle";
import { DATA_TABS, PageTabs } from "@/components/ui/PageTabs";
import { DataTable } from "@/components/ui/DataTable";
import { MoreRows } from "@/components/ui/MoreRows";
import Link from "next/link";
import { VsLine, vs, type Vs } from "@/components/Card";
import { Shell, ago } from "@/components/Shell";
import { Panel } from "@/components/Panel";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { channelLabel } from "@/lib/channels";
import { prisma } from "@/lib/db";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { segment } from "@/lib/adsignals/segments";
import { identityLift, trackingStart } from "@/lib/lift/identity";
import { orderLift, summarize, LOOKBACK_DAYS, type OrderLift } from "@/lib/lift/orders";
import { getLift } from "@/lib/lift/platforms";
import { dateShort, orderHref } from "@/lib/search";
import { dayKey } from "@/lib/tz";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

const int = (n: number | null | undefined) => fmt(n ?? 0, "int");
const money = (n: number) => fmt(n, "money");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const dash = <span className="muted">–</span>;
const short = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : int(n));

function Kpi({ label, value, note, vs }: { label: string; value: string; note?: React.ReactNode; vs?: Vs }) {
  return (
    <div className="kpi bg-[var(--surface-1)] px-4 py-3">
      <div className="muted text-xs">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{value}</div>
      <VsLine c={vs} />
      {note && <div className="muted mt-0.5 text-xs">{note}</div>}
    </div>
  );
}

function Channels({ list, keep }: { list: string[]; keep: string }) {
  if (!list.length) return dash;
  return <>{list.map((c, i) => <span key={c + i}>{i > 0 && ", "}<ChannelLink channel={c} keep={keep} /></span>)}</>;
}

function shopText(o: OrderLift) {
  if (!o.shop.length) return "no visit kept";
  const names = o.shop.map((s) => channelLabel(s.channel));
  return names.length > 1 && names[0] !== names[1] ? `${names[0]} first, ${names[1]} last` : names[0];
}

export default async function TrackingAdded({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const keep = qs(f, {});
  const [ol, id, pol, pid, lift, start, accounts] = await Promise.all([
    orderLift(f.range), identityLift(f.range), f.compareRange ? orderLift(f.compareRange) : null, f.compareRange ? identityLift(f.compareRange) : null, getLift(), trackingStart(),
    prisma.adAccount.findMany({ select: { id: true, name: true } }),
  ]);
  const s = summarize(ol.rows);
  const ps = pol ? summarize(pol.rows) : null; // the same counts for the comparison dates
  const listed = ol.rows.filter((o) => o.extraSourced.length || o.foundSource || o.browsers > 1 || o.partner || o.extraVisits);
  const accName = new Map(accounts.map((a) => [a.id, a.name]));
  const startDay = start ? dayKey(start) : null;
  const beforeStart = startDay && f.range.from < startDay;
  const kl = lift?.klaviyo && "days" in lift.klaviyo ? lift.klaviyo.days.filter((d) => d.day >= f.range.from && d.day <= f.range.to) : [];
  const klTot = kl.reduce((a, d) => ({ sent: a.sent + d.sent, inK: a.inK + d.inKlaviyo, saw: a.saw + d.klaviyoAlsoSaw }), { sent: 0, inK: 0, saw: 0 });
  const mainBuyers = lift?.meta.filter((m) => m.segment === "buyers_2y" && m.low != null).sort((a, b) => (b.high ?? 0) - (a.high ?? 0))[0];
  const batches = (lift?.googleBatches ?? []).filter((x) => x.at.slice(0, 10) >= f.range.from);
  const gAccepted = batches.reduce((a, x) => a + (x.status === "SUCCESS" || x.status === "PARTIAL_SUCCESS" ? (x.records ?? x.sent) - x.errors.reduce((e, r) => e + r.count, 0) : 0), 0);
  const gErrors = batches.flatMap((x) => x.errors);

  return (
    <Shell path="/added" sp={searchParams}>
      <div className="page-head">
        <PageTitle>Data quality</PageTitle>
        <span className="muted">What our own tracking knows that Shopify, Meta, Google and Klaviyo did not get on their own. Every number is a count of real records, compared with what each platform reports.</span>
      </div>
      <PageTabs f={f} active="/added" tabs={DATA_TABS} label="Data quality" />
      {beforeStart && <div className="banner text-xs">Our tracking started recording on <b>{startDay}</b>. Nothing before that date can show here.</div>}

      <div className="kpis grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Orders we know more about" value={int(s.any.orders)} vs={vs(s.any.orders, ps?.any.orders, "int")} note={<>{pct(s.any.orders, ol.tracked)} of the {int(ol.tracked)} orders we tracked · {money(s.any.sales)}</>} />
        <Kpi label="Marketing visits Shopify left out" value={int(s.extraSourced.visits)} vs={vs(s.extraSourced.visits, ps?.extraSourced.visits, "int")} note={`ads, emails, partners · on ${int(s.extraSourced.orders)} orders`} />
        <Kpi label="No source in Shopify, we found one" value={int(s.foundSource.orders)} vs={vs(s.foundSource.orders, ps?.foundSource.orders, "int")} note={money(s.foundSource.sales)} />
        <Kpi label="Shoppers joined across browsers" value={int(id.joined.people)} vs={vs(id.joined.people, pid?.joined.people, "int")} note={`${int(id.joined.browsers)} browsers or devices`} />
        <Kpi label="Meta matched from our buyer list" value={mainBuyers ? `${short(mainBuyers.low!)} to ${short(mainBuyers.high!)}` : "–"} note={mainBuyers ? `of ${int(mainBuyers.sent)} we sent (Meta's estimate)` : "not read yet"} />
        <Kpi label="Visits added to Klaviyo profiles" value={int(id.klaviyo.visits)} vs={vs(id.klaviyo.visits, pid?.klaviyo.visits, "int")} note={`${int(id.klaviyo.visitors)} browsers of known shoppers`} />
      </div>

      <Panel title="Orders: what we saw that Shopify's record does not have" right={<span>{fmtRange(f.range)}</span>}>
        <DataTable>
          <thead><tr><th>What</th><th className="num">Orders</th><th className="num">Sales</th><th className="num">Visits</th><th>How we know</th></tr></thead>
          <tbody>
            <tr><td className="font-medium">Visits from an ad, email or partner that Shopify&apos;s record leaves out</td><td className="num">{int(s.extraSourced.orders)}</td><td className="num">{money(s.extraSourced.sales)}</td><td className="num">{int(s.extraSourced.visits)}</td>
              <td className="muted text-xs">Our visit came from a marketing source and was more than 30 minutes away from both visits Shopify kept for the order</td></tr>
            <tr><td className="font-medium">Shopify&apos;s record shows no source, we saw one</td><td className="num">{int(s.foundSource.orders)}</td><td className="num">{money(s.foundSource.sales)}</td><td className="num">{dash}</td>
              <td className="muted text-xs">Shopify&apos;s first and last visit have no UTM tags and no outside referrer; one of our visits before the order came from a source</td></tr>
            <tr><td className="font-medium">Bought after visiting on more than one browser or device</td><td className="num">{int(s.multiBrowser.orders)}</td><td className="num">{money(s.multiBrowser.sales)}</td><td className="num">{dash}</td>
              <td className="muted text-xs">Shopify sees one browser per order; we joined the shopper&apos;s browsers by email, phone, account or an email click</td></tr>
            <tr><td className="font-medium">Which affiliate partner sent them</td><td className="num">{int(s.partner.orders)}</td><td className="num">{money(s.partner.sales)}</td><td className="num">{dash}</td>
              <td className="muted text-xs">Impact&apos;s partner number is in the link; Shopify&apos;s record keeps the landing page without it</td></tr>
            <tr><td className="font-medium">Any visit Shopify&apos;s record leaves out</td><td className="num">{int(s.extraVisits.orders)}</td><td className="num">{money(s.extraVisits.sales)}</td><td className="num">{int(s.extraVisits.visits)}</td>
              <td className="muted text-xs">Shopify keeps only the first and last visit before an order; we keep every one</td></tr>
          </tbody>
        </DataTable>
        <p className="muted border-t border-[var(--grid)] px-4 py-2 text-xs">
          Compared order by order with Shopify&apos;s record (its first and last visit before the order, as Shopify&apos;s API gives them). Our visits count from {LOOKBACK_DAYS} days before each order.
          {" "}{int(ol.tracked)} of {int(ol.orders)} Online Store orders in these dates were tied to a shopper by our tracking; the other {int(ol.orders - ol.tracked)} cannot be compared.
        </p>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Marketing visits Shopify left out, by channel">
          <DataTable>
            <thead><tr><th>Channel</th><th className="num">Visits</th><th className="num">Orders</th></tr></thead>
            <tbody>
              {s.channels.map((c) => <tr key={c.channel}><td><ChannelLink channel={c.channel} keep={keep} /></td><td className="num">{int(c.visits)}</td><td className="num">{int(c.orders)}</td></tr>)}
              {!s.channels.length && <tr><td colSpan={3} className="muted">None in these dates.</td></tr>}
            </tbody>
          </DataTable>
        </Panel>

        <Panel title="Shoppers we kept recognizing">
          <DataTable>
            <thead><tr><th>What</th><th className="num">Count</th><th>Why a browser alone would lose them</th></tr></thead>
            <tbody>
              <tr><td className="font-medium">Shoppers joined across browsers or devices</td><td className="num">{int(id.joined.people)}</td><td className="muted text-xs">Each browser has its own cookie; we joined them by email, phone, account or an email click</td></tr>
              <tr><td className="font-medium">Browsers recognized again from a backup copy</td><td className="num">{int(id.keys.browser)}</td><td className="muted text-xs">Their cookie was gone; our ID came back from a copy kept elsewhere in the browser</td></tr>
              <tr><td className="font-medium">Recognized from a Klaviyo email click</td><td className="num">{int(id.keys.kx)}</td><td className="muted text-xs">The link&apos;s click id told us who it was, even on a new browser</td></tr>
              <tr><td className="font-medium">Came back after more than 7 days, still known</td><td className="num">{int(id.returns.all)}</td><td className="muted text-xs">{int(id.returns.apple)} of them on Safari or iPhone, which wipes cookies set by a page&apos;s script after 7 days. Our ID is set by syruvia.com itself (since Dec 14)</td></tr>
            </tbody>
          </DataTable>
        </Panel>
      </div>

      <Panel title="Meta and Google: what we sent and what they matched" right={lift ? <span>read from Meta and Google {ago(new Date(lift.at))}</span> : <span>not read yet</span>}>
        <DataTable>
          <thead><tr><th>Platform</th><th>Audience</th><th className="num">We sent</th><th className="num">They matched</th><th>Status</th></tr></thead>
          <tbody>
            {(lift?.meta ?? []).map((m) => (
              <tr key={m.id}><td>Meta · {accName.get(`meta:${m.account}`) ?? m.account}</td><td>{segment(m.segment)?.name ?? m.segment}</td><td className="num">{int(m.sent)}</td>
                <td className="num">{m.low != null && m.high != null ? (m.high <= 1000 ? "under 1,000" : `${int(m.low)} to ${int(m.high)}`) : dash}</td><td className="muted text-xs">{m.error ?? m.status ?? ""}</td></tr>
            ))}
            {(lift?.google ?? []).map((g) => (
              <tr key={g.id}><td>Google · {accName.get(`google:${g.account}`) ?? g.account}</td><td>{segment(g.segment)?.name ?? g.segment}</td><td className="num">{int(g.sent)}</td>
                <td className="num">{g.search != null || g.display != null ? <>{int(g.search)} Search · {int(g.display)} YouTube/Display</> : dash}</td>
                <td className="muted text-xs">{g.error ?? [g.matchRate != null ? `match rate ${g.matchRate}%` : null, g.status ? g.status.toLowerCase() : null].filter(Boolean).join(" · ")}</td></tr>
            ))}
            {!lift?.meta.length && !lift?.google.length && <tr><td colSpan={5} className="muted">Nothing read yet. The numbers come from Meta and Google once an hour.</td></tr>}
          </tbody>
        </DataTable>
        <p className="muted border-t border-[var(--grid)] px-4 py-2 text-xs">
          They matched = how many of our customers the platform found among its own users, as the platform reports it. Meta gives a range and shows nothing below 1,000 (it then reports 1,000). Google reports sizes only once a list has 1,000 matched people, and lists take up to 48 hours to fill.
        </p>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Purchases sent to Google">
          <DataTable>
            <tbody>
              <tr><td>Purchases we sent (orders in these dates)</td><td className="num">{int(id.google.sent)}</td></tr>
              <tr><td>with a Google ad click our tracking caught</td><td className="num">{int(id.google.withClick)}</td></tr>
              <tr><td>with the buyer&apos;s email (hashed)</td><td className="num">{int(id.google.withEmail)}</td></tr>
              <tr><td>Google accepted, by its own report (batches sent in these dates)</td><td className="num">{batches.length ? int(gAccepted) : dash}</td></tr>
              {gErrors.map((e, i) => <tr key={i}><td className="text-[var(--bad-text)]">Google refused: {e.reason.toLowerCase().replace(/_/g, " ")}</td><td className="num">{int(e.count)}</td></tr>)}
            </tbody>
          </DataTable>
          <p className="muted border-t border-[var(--grid)] px-4 py-2 text-xs">
            Google joins each one to the purchase its own tag counted, by order id, and uses the click and email to credit the right ad. Google does not report which of them its tag had missed.
            {!batches.length && id.google.sent > 0 && " Google's report is kept for batches sent from now on."}
          </p>
        </Panel>

        <Panel title="Klaviyo" right={lift?.klaviyo && "error" in lift.klaviyo ? <span className="text-[var(--bad-text)]">{lift.klaviyo.error}</span> : null}>
          <DataTable>
            <tbody>
              <tr><td>Visits we sent to shoppers&apos; Klaviyo profiles</td><td className="num">{int(kl.length ? klTot.sent : id.klaviyo.visits)}</td></tr>
              <tr><td>Klaviyo holds, by its own records</td><td className="num">{kl.length ? int(klTot.inK) : dash}</td></tr>
              <tr><td>Klaviyo&apos;s own site script also saw that shopper that day</td><td className="num">{kl.length ? int(klTot.saw) : dash}</td></tr>
              <tr className="font-medium"><td>Visits only our tracking told Klaviyo about</td><td className="num">{kl.length ? int(Math.max(0, klTot.inK - klTot.saw)) : dash}</td></tr>
            </tbody>
          </DataTable>
          <p className="muted border-t border-[var(--grid)] px-4 py-2 text-xs">Klaviyo&apos;s script only knows a shopper who clicked a Klaviyo email or typed their email on that same browser. Ours sends each visit with where it came from, pages, products and cart progress.</p>
        </Panel>
      </div>

      <Panel title="Orders" right={<span>{listed.length.toLocaleString("en-US")} orders · click an order to see every visit</span>}>
        <MoreRows><DataTable>
          <thead><tr><th>Order</th><th>Date</th><th className="num">Sales</th><th>Shopify&apos;s record</th><th className="num">Our visits</th><th className="num">Browsers</th><th>Marketing visits Shopify left out</th><th>Partner</th></tr></thead>
          <tbody>
            {listed.map((o) => (
              <tr key={o.id}>
                <td><Link className="rec-link" href={`${orderHref(o.id)}${keep}`}>{o.name}</Link></td>
                <td>{dateShort(o.at)}</td><td className="num">{money(o.net)}</td>
                <td className="text-xs">{shopText(o)}{o.foundSource && <span className="ml-1 text-[var(--good-text)]">· we found <Channels list={o.foundSource} keep={keep} /></span>}</td>
                <td className="num">{o.ours}</td><td className="num">{o.browsers}</td>
                <td className="text-xs"><Channels list={[...new Set(o.extraSourced.map((v) => v.channel))]} keep={keep} /></td>
                <td className="text-xs">{o.partner ? `Impact ${o.partner}` : ""}</td>
              </tr>
            ))}
            {!listed.length && <tr><td colSpan={8} className="muted">No orders in these dates where our tracking saw more than Shopify&apos;s record.</td></tr>}
          </tbody>
        </DataTable></MoreRows>
      </Panel>
      {lift?.errors.length ? <p className="muted text-xs">Last read had problems: {lift.errors.join("; ")}</p> : null}
    </Shell>
  );
}
