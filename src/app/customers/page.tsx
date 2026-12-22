import { DataTable, TableNote } from "@/components/ui/DataTable";
import Link from "next/link";
import { ModelPick } from "@/components/ui/ModelPick";
import { ServerColumns } from "@/components/charts/ServerColumns";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { vs } from "@/components/Card";
import { getFilters, qs } from "@/lib/filters";
import { RFM_SEGMENTS, cohorts, customerSummary, ltvByChannel, ltvCurve, rfm } from "@/lib/customers";
import { adAgg } from "@/lib/metrics";
import { byModel } from "@/lib/attribution";
import { fmt, fmtCredit } from "@/lib/format";
import { CustomerTabs } from "@/components/customers/Tabs";
import { InfoTip } from "@/components/ui/InfoTip";
import { PageSearch } from "@/components/search/PageSearch";
import { fmtRange, fmtMonth } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const rate = (a: number, b: number) => (b ? a / b : 0);

export default async function Customers({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const view = one(searchParams.cohort) === "retention" ? "retention" : "value";
  const c = f.compareRange;
  const [s, ps, pAds, curve, gpCurve, coh, seg, byCh, ads] = await Promise.all([
    customerSummary(f.range, f.channels), c ? customerSummary(c, f.channels) : null, c ? adAgg(c) : null, ltvCurve(f.channels), ltvCurve(f.channels, true), cohorts(f.channels), rfm(f.channels),
    ltvByChannel(f.channels, f.model, f.window), adAgg(f.range),
  ]);
  const spend = ads.reduce((a, x) => a + x.spend, 0);
  const cac = rate(spend, s.newCustomers);
  const pCac = ps && pAds ? rate(pAds.reduce((a, x) => a + x.spend, 0), ps.newCustomers) : null; // same, for the comparison dates
  // Expected 1-year value: where cohorts are not a year old yet, scale 90-day value by the 365/90 ratio seen in older ones (or a 1.6x default).
  const oneYear = curve.n365 >= 50 ? curve.d365 : curve.d90 * 1.6;
  const oneYearGp = gpCurve.n365 >= 50 ? gpCurve.d365 : gpCurve.d90 * 1.6;
  const maxM = Math.max(0, ...coh.map((c) => c.net.length - 1));
  const segTotal = seg.reduce((a, x) => a + x.customers, 0);

  return (
    <Shell path="/customers" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="page">Customers</h1>
        <span className="muted text-sm">Selected sales channels · {fmtRange(f.range)}</span>
      </div>
      <CustomerTabs f={f} active="/customers" right={<PageSearch kind="customer" placeholder="Search customers by name, email or phone" label="Search customers" className="sm:w-80" />} />

      <section className="kpis grid-cols-2 md:grid-cols-4">
        <Stat label="Customers who ordered" v={fmt(s.customers, "int")} info="customersOrdered" vs={vs(s.customers, ps?.customers, "int")} />
        <Stat label="New customers" v={fmt(s.newCustomers, "int")} info="newCustomers" vs={vs(s.newCustomers, ps?.newCustomers, "int")} />
        <Stat label="Returning customers" v={fmt(s.returning, "int")} hint={`${fmt(rate(s.returningSales, s.sales), "pct")} of sales`} vs={vs(s.returning, ps?.returning, "int")} info="returningCustomers" infoExtra="The share of sales below it = net sales of repeat orders ÷ net sales of all orders in these dates (cancelled orders left out)." />
        <Stat label="Repeat rate (all time)" v={fmt(rate(s.repeatCustomers, s.allCustomers), "pct")} hint="customers with 2+ orders" info="repeatRateAllTime" />
        <Stat label="Days to 2nd order" v={s.daysTo2nd ? s.daysTo2nd.toFixed(0) : "–"} hint="median" info="daysTo2nd" />
        <Stat label="Ad cost per new customer" v={cac ? fmt(cac, "money") : "–"} hint="all ad spend / new customers" info="customerCac" vs={cac && pCac ? vs(cac, pCac, "money", { good: "down" }) : undefined} />
        <Stat label="Expected 1-year value" v={fmt(oneYear, "money")} hint={curve.n365 >= 50 ? "from customers over a year old" : "estimate from 90-day value"} info="expectedYearValue" />
        <Stat label="1-year profit : CAC" v={cac ? fmt(oneYearGp / cac, "ratio") : "–"} hint="profit after COGS, shipping and fees" info="yearProfitToCac" />
      </section>

      <section className="card p-4">
        <h2 className="section mb-2">Average sales per customer since their first order<InfoTip term="salesCurve" /></h2>
        <ServerColumns ariaLabel="Average sales per customer since their first order" height={180} format="money" items={([["First order", curve.d0], ["30 days", curve.d30], ["60 days", curve.d60], ["90 days", curve.d90], ["180 days", curve.d180], ["1 year", curve.d365]] as [string, number][])
          .map(([at, v]) => ({ key: at, label: at, value: Math.round(v), tip: [`${fmt(Math.round(v), "money")} net sales per customer`] }))} />
        <p className="muted mt-1 text-xs">Each point only counts customers whose first order is at least that long ago{!curve.d180 || !curve.d365 ? `; ${!curve.d180 ? "180 days and 1 year are" : "1 year is"} blank until customers are old enough` : ""}. Gross profit per customer at 90 days: {fmt(gpCurve.d90, "money")}.</p>
      </section>

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="section mr-2">Monthly cohorts<InfoTip term="cohorts" /></h2>
          <span className="seg" role="group" aria-label="Show">
          <Link href={`/customers${qs(f, { cohort: null })}`} className={view === "value" ? "on" : ""} aria-current={view === "value" ? "true" : undefined}>Sales per customer (running total)</Link>
          <Link href={`/customers${qs(f, { cohort: "retention" })}`} className={view === "retention" ? "on" : ""} aria-current={view === "retention" ? "true" : undefined}>% who bought that month</Link>
          </span>
        </div>
        <DataTable>
          <thead><tr><th>First order</th><th className="num">Customers</th>{Array.from({ length: maxM + 1 }, (_, m) => <th key={m} className="num">M{m}</th>)}</tr></thead>
          <tbody>
            {coh.map((c) => {
              let run = 0;
              return (
                <tr key={c.cohort}>
                  <td>{fmtMonth(c.cohort)}</td>
                  <td className="num">{fmt(c.size, "int")}</td>
                  {Array.from({ length: maxM + 1 }, (_, m) => {
                    const months = monthsSince(c.cohort);
                    if (m > months) return <td key={m} />;
                    run += c.net[m] ?? 0;
                    const v = view === "value" ? rate(run, c.size) : rate(c.buyers[m] ?? 0, c.size);
                    const shade = view === "value" ? rate(v, oneYear * 1.2) : m === 0 ? 0 : v * 4;
                    return <td key={m} className="num" style={{ background: `color-mix(in srgb, var(--series-1) ${Math.round(Math.min(1, shade) * 45)}%, transparent)` }}>{view === "value" ? fmt(v, "money") : m === 0 ? "100%" : fmt(v, "pct")}</td>;
                  })}
                </tr>
              );
            })}
            {!coh.length && <tr><td colSpan={3} className="muted">No customers yet.</td></tr>}
          </tbody>
        </DataTable>
      </section>

      <div className="grid gap-6 2xl:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Customer groups<InfoTip term="customerGroups" /></h2>
          <DataTable>
            <thead><tr><th>Group</th><th>Who</th><th className="num">Customers</th><th className="num">Share</th><th className="num">Lifetime sales</th><th className="num">Avg orders</th><th className="num">Days since last</th></tr></thead>
            <tbody>
              {seg.map((r) => (
                <tr key={r.seg}>
                  <td className="font-medium">{r.seg}</td>
                  <td className="muted text-xs">{RFM_SEGMENTS[r.seg]}</td>
                  <td className="num">{fmt(r.customers, "int")}</td>
                  <td className="num">{fmt(rate(r.customers, segTotal), "pct")}</td>
                  <td className="num">{fmt(r.spent, "money")}</td>
                  <td className="num">{fmtCredit(r.orders)}</td>
                  <td className="num">{r.days.toFixed(0)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <p className="muted mt-2 text-xs">&quot;At risk&quot; and &quot;Needs a nudge&quot; are the best win-back audiences for Klaviyo.</p>
        </section>

        <section className="card overflow-x-auto p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="section">Which channels bring customers worth the most<InfoTip term="channelValue" /></h2><ModelPick value={f.model} /></div>
          <DataTable>
            <thead><tr><th>Channel that won them</th><th className="num">New customers</th><th className="num">First order</th><th className="num">90-day sales</th><th className="num">Ordered again in 90 days</th></tr></thead>
            <tbody>
              {byCh.map((r) => (
                <tr key={r.channel}>
                  <td><ChannelLink channel={r.channel} keep={qs(f)} /></td>
                  <td className="num">{r.customers.toFixed(0)}</td>
                  <td className="num">{fmt(rate(r.first, r.customers), "money")}</td>
                  <td className="num">{fmt(rate(r.d90, r.customers), "money")}</td>
                  <td className="num">{fmt(rate(r.repeat, r.customers), "pct")}</td>
                </tr>
              ))}
              {!byCh.length && <tr><td colSpan={5} className="muted">Needs customers whose first order is at least 90 days old, with attribution.</td></tr>}
            </tbody>
          </DataTable>
          <TableNote>Credited by {byModel(f.model)}. Customers whose first order was 90 days to 15 months ago. For every order on record, by campaign and by first product, see <Link className="rec-link" href={`/customers/ltv${qs(f, {})}`}>Lifetime value by source</Link>.</TableNote>
        </section>
      </div>
    </Shell>
  );
}

function monthsSince(cohort: string) {
  const [y, m] = cohort.split("-").map(Number);
  const now = new Date();
  return (now.getUTCFullYear() - y) * 12 + now.getUTCMonth() + 1 - m;
}
