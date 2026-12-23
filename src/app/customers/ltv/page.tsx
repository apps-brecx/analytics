import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { Panel } from "@/components/Panel";
import { MiniBar, Note } from "@/components/site/Bits";
import { CustomerTabs, Seg } from "@/components/customers/Tabs";
import { getFilters, qs } from "@/lib/filters";
import { cohorts, ltvCurve } from "@/lib/customers";
import { fmtMonth } from "@/lib/days";
import { fmt } from "@/lib/format";
import { LTV_COHORTS, LTV_DIMS, LTV_WINDOWS, ltvBySource, type LtvCohort, type LtvDim, type LtvWindow } from "@/lib/ltv";
import { InfoTip } from "@/components/ui/InfoTip";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const rate = (a: number, b: number) => (b ? a / b : 0);
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

export default async function LtvPage({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const dim = (one(searchParams.by) ?? "source") as LtvDim;
  const by: LtvDim = dim in LTV_DIMS ? dim : "source";
  const w = Number(one(searchParams.days));
  const win: LtvWindow = (LTV_WINDOWS as readonly number[]).includes(w) ? (w as LtvWindow) : 180;
  const c = one(searchParams.cohort) as LtvCohort | null;
  const cohort: LtvCohort = c && c in LTV_COHORTS ? c : "12m";
  const keep = { by: by === "source" ? null : by, days: win === 180 ? null : String(win), cohort: cohort === "12m" ? null : cohort, months: one(searchParams.months) === "retention" ? "retention" : null };
  const link = (over: Record<string, string | null>) => `/customers/ltv${qs(f, { ...keep, ...over })}`;

  const view = one(searchParams.months) === "retention" ? "retention" : "value";
  const [r, coh, curve] = await Promise.all([ltvBySource(f.channels, by, win, cohort), cohorts(f.channels), ltvCurve(f.channels)]);
  const maxM = Math.max(0, ...coh.map((x) => x.net.length - 1));
  // Full colour in the months table = 1.2 times what a customer is worth after a year (worked out as on Customers).
  const oneYear = curve.n365 >= 50 ? curve.d365 : curve.d90 * 1.6;
  const t = r.total;
  const best = Math.max(1, ...r.groups.map((g) => rate(g.value, g.customers)));
  const showCac = by === "source" && r.groups.some((g) => g.cac);

  return (
    <Shell path="/customers/ltv" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Lifetime value</PageTitle>
        <span className="muted text-sm">Selected sales channels{r.start ? ` · first orders ${day(r.start)} to ${day(r.end)}` : ""}</span>
      </div>
      <CustomerTabs f={f} active="/customers/ltv" right={<>
        <Seg label="Value after" options={LTV_WINDOWS.map((d) => [String(d), d === 365 ? "1 year" : `${d} days`])} on={String(win)} href={(v) => link({ days: v === "180" ? null : v })} />
        <Seg label="Customers" options={Object.keys(LTV_COHORTS).map((k) => [k, k === "12m" ? "12 months" : k === "24m" ? "24 months" : "All"])} on={cohort} href={(v) => link({ cohort: v === "12m" ? null : v })} />
      </>} />

      {(by === "source" || by === "campaign") && r.noTags > 0 && (
        <div className="banner warn">Still loading Shopify&apos;s visit records with ad tags for {fmt(r.noTags, "int")} of {fmt(r.web, "int")} first orders ({fmt(rate(r.noTags, r.web), "pct")}). Until then those are read from the landing page and referrer only, so a click on a Facebook or Instagram ad can show as organic social. This fills in on its own within a few hours.</div>
      )}

      {t.customers === 0 ? (
        <section className="card p-6 text-center">
          <div className="text-[15px] font-semibold">Not enough history yet</div>
          <p className="muted mx-auto mt-1 max-w-xl text-sm">Lifetime value by day {win} needs customers whose first order was at least {win} days ago in the selected sales channels. Try a shorter window ({LTV_WINDOWS.filter((d) => d < win).map((d) => `${d} days`).join(" or ") || "none shorter"}) or pick more sales channels at the top.</p>
        </section>
      ) : <>
      <section className="kpis grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="New customers counted" v={fmt(t.customers, "int")} hint={`first order at least ${win} days ago`} info="ltvCustomers" />
        <Stat label="First order" v={fmt(rate(t.firstNet, t.customers), "money")} hint="net sales, average" info="ltvFirstOrder" />
        <Stat label={`Sales by day ${win}`} v={fmt(rate(t.value, t.customers), "money")} hint="per customer, first order included" info="ltvSales" infoExtra={`Here N = ${win} days.`} />
        <Stat label={`Profit by day ${win}`} v={fmt(rate(t.profit, t.customers), "money")} hint="before ad spend" info="ltvProfit" infoExtra={`Here N = ${win} days.`} />
        <Stat label={`Ordered again by day ${win}`} v={fmt(rate(t.repeaters, t.customers), "pct")} hint={`${fmt(t.repeaters, "int")} customers`} info="ltvRepeat" infoExtra={`Window: ${win} days from the first order.`} />
        <Stat label="Value vs first order" v={fmt(rate(t.value, t.firstNet), "ratio")} hint={`sales by day ${win} ÷ first order`} info="ltvMultiple" />
      </section>

      <Panel title={<span className="flex flex-wrap items-center gap-2">Group new customers by
        <Seg label="Group by" options={Object.entries(LTV_DIMS).map(([k, l]) => [k, l])} on={by} href={(v) => link({ by: v === "source" ? null : v })} /></span>}>
        <DataTable>
          <thead><tr>
            <th>{LTV_DIMS[by]}</th><th className="num"><InfoTip term="ltvCustomers" />New customers</th><th className="num"><InfoTip term="ltvFirstOrder" />First order</th>
            <th className="num"><InfoTip term="ltvSales" />Sales by day {win}</th><th className="num"><InfoTip term="ltvProfit" />Profit by day {win}</th><th className="num"><InfoTip term="ltvRepeat" />Ordered again</th><th className="num"><InfoTip term="ltvOrdersEach" />Orders each</th>
            <th className="num"><InfoTip term="ltvMultiple" />vs first order</th>{showCac && <th className="num"><InfoTip term="ltvCac" />Ad spend per new customer</th>}
          </tr></thead>
          <tbody>
            {r.groups.map((g) => (
              <tr key={g.key}>
                <td className="max-w-[22rem]">
                  <div className="truncate font-medium">{g.href ? <Link className="rec-link" href={`${g.href}${qs(f, {})}`}>{g.label}</Link> : g.label}</div>
                  {g.sub && <div className="muted truncate text-xs">{g.sub}</div>}
                </td>
                <td className="num">{fmt(g.customers, "int")}<div className="muted text-xs">{fmt(rate(g.customers, t.customers), "pct")}</div></td>
                <td className="num">{fmt(rate(g.firstNet, g.customers), "money")}</td>
                <td className="num"><span className="mr-2 hidden lg:inline"><MiniBar v={rate(rate(g.value, g.customers), best)} /></span>{fmt(rate(g.value, g.customers), "money")}</td>
                <td className="num">{fmt(rate(g.profit, g.customers), "money")}{g.uncosted > 0 && <div className="muted text-xs" title="Customers with at least one order that has a product with no cost in Inventory Hub">{fmt(rate(g.uncosted, g.customers), "pct")} missing a cost</div>}</td>
                <td className="num">{fmt(rate(g.repeaters, g.customers), "pct")}</td>
                <td className="num">{rate(g.orders, g.customers).toFixed(2)}</td>
                <td className="num">{fmt(rate(g.value, g.firstNet), "ratio")}</td>
                {showCac && <td className="num">{g.cac ? <>{fmt(rate(g.cac.spend, g.cac.customers), "money")}<div className="muted text-xs">since {day(g.cac.from)}</div></> : <span className="muted">–</span>}</td>}
              </tr>
            ))}
            {!r.groups.length && <tr><td colSpan={9} className="muted">No customers whose first order is at least {win} days old in the selected sales channels.</td></tr>}
          </tbody>
        </DataTable>
      </Panel>
      </>}

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="section mr-2">Monthly cohorts<InfoTip term="cohorts" /></h2>
          <span className="seg" role="group" aria-label="Show">
          <Link prefetch={false} href={`/customers/ltv${qs(f, { ...keep, months: null })}`} className={view === "value" ? "on" : ""} aria-current={view === "value" ? "true" : undefined}>Sales per customer (running total)</Link>
          <Link prefetch={false} href={`/customers/ltv${qs(f, { ...keep, months: "retention" })}`} className={view === "retention" ? "on" : ""} aria-current={view === "retention" ? "true" : undefined}>% who bought that month</Link>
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

      <Note fold="How this is worked out"> A customer&apos;s first order is their earliest order that was not cancelled, on any sales channel; they count here when that order is on a selected sales channel and at least {win} days old.
        Sales by day {win} adds net sales (after discounts and refunds, before shipping and tax) of all their orders on the selected channels in the {win} days from the first order, the first order included.
        Profit takes off product cost, shipping labels and payment fees and adds shipping charged, the same as the customer page; products with no cost in Inventory Hub count as $0 cost, so profit is too high where the table says a cost is missing.
        {by === "source" || by === "campaign" ? <> Where they came from is the earliest visit we know of before the first order. Our own tracking&apos;s earliest visit, on any of the customer&apos;s browsers or devices, is used when it is more than 30 minutes older than Shopify&apos;s record of their first visit; otherwise it is Shopify&apos;s record (its landing page, referrer and UTM tags), read with the same rules as the attribution page.
          Our tracking started on Dec 9 2026, so it only counts for customers whose first order came after that; {r.fromTracking ? <>here it gave an earlier first visit for {fmt(r.fromTracking, "int")} of {fmt(t.customers, "int")} customers.</> : <>none of the customers counted here are that recent yet.</>}
          {" "}Orders placed on a marketplace, like TikTok Shop or Target, have no website visit and are shown by that sales channel.</> : null}
        {showCac ? <> Ad spend per new customer counts only customers and spend from the first day the dashboard has that platform&apos;s spend; it splits all of the platform&apos;s spend over the new customers whose first visit came from its ads, so it will read high when a platform also wins orders the store cannot trace to a click.</> : null}
        {" "}Marketplace customers (TikTok Shop, Target, Temu) often get a new customer record per order, so their repeat rate reads lower than it is.
      </Note>
    </Shell>
  );
}

function monthsSince(cohort: string) {
  const [y, m] = cohort.split("-").map(Number);
  const now = new Date();
  return (now.getUTCFullYear() - y) * 12 + now.getUTCMonth() + 1 - m;
}
