import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import Link from "next/link";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import { productHref } from "@/lib/search";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { Panel } from "@/components/Panel";
import { Note } from "@/components/site/Bits";
import { CustomerTabs, Seg } from "@/components/customers/Tabs";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { ownerState } from "@/lib/connect/owner";
import { dueToReorder, reorderStats } from "@/lib/reorder";
import { InfoTip } from "@/components/ui/InfoTip";
import { MoreRows } from "@/components/ui/MoreRows";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const rate = (a: number, b: number) => (b ? a / b : 0);
const DAY = 86_400_000;
const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const days = (v: number | null) => (v == null ? "–" : `${Math.round(v)}`);

export default async function ReorderPage({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const { isOwner } = await ownerState();
  const a = Number(one(searchParams.ahead));
  const ahead = [7, 14, 30].includes(a) ? a : 14;
  const keep = { ahead: ahead === 14 ? null : String(ahead) };
  const [stats, due] = await Promise.all([reorderStats(f.channels), isOwner ? dueToReorder(f.channels, { aheadDays: ahead, overdueDays: 30, limit: 500 }) : Promise.resolve(null)]);
  const reliable = stats.filter((s) => s.reliable);
  const now = Date.now();
  const overdue = due?.filter((d) => d.dueAt.getTime() < now).length ?? 0;

  return (
    <Shell path="/customers/reorder" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Due to reorder</PageTitle>
        <span className="muted text-sm">Selected sales channels · all orders on record</span>
      </div>
      <CustomerTabs f={f} active="/customers/reorder" />

      <section className="kpis grid-cols-2 md:grid-cols-4">
        <Stat label="Products with reorder timing" v={fmt(reliable.length, "int")} hint="at least 20 reorders seen" info="reorderProducts" />
        <Stat label="Typical days to reorder" v={days(median(reliable.map((s) => s.median!).filter((x) => x != null)))} hint="middle product, by median" info="typicalReorderDays" />
        <Stat label={`Due in the next ${ahead} days`} v={due ? fmt(due.length - overdue, "int") : "–"} hint={due ? "customers" : "sign in to see"} info="dueSoon" />
        <Stat label="Overdue up to 30 days" v={due ? fmt(overdue, "int") : "–"} hint={due ? "customers past their usual time" : "sign in to see"} info="overdue" />
      </section>

      <Panel title="How long each product lasts" right={<span>Products bought by at least 20 customers</span>}>
        <DataTable className="wide tall-heads">
          <thead><tr>
            <th>Product</th><th className="num">Customers</th><th className="num">Reorders seen</th>
            <th className="num">Days to reorder<InfoTip term="daysToReorder" /></th>
            <th className="num">Usual range<InfoTip term="usualRange" /></th>
            <th className="num">Days per unit<InfoTip term="daysPerUnit" /></th>
            <th className="num">Usual quantity<InfoTip term="usualQty" /></th>
            <th className="num">Bought again within 180 days<InfoTip term="rebuy180" /></th>
            <th className="num">Next order of anything<InfoTip term="nextAny" /></th>
          </tr></thead>
          <tbody>
            {stats.map((s) => (
              <tr key={s.key} className={s.reliable ? undefined : "text-[var(--text-secondary)]"}>
                <td className="max-w-[22rem] truncate">{s.productId ? <Link className="rec-link" href={`/products/${s.productId}${qs(f, {})}`}>{s.title}</Link> : s.title}</td>
                <td className="num">{fmt(s.buyers, "int")}</td>
                <td className="num">{fmt(s.gaps, "int")}</td>
                <td className="num font-medium">{s.reliable ? days(s.median) : <span title="Fewer than 20 reorders seen">{days(s.median)}*</span>}</td>
                <td className="num">{s.p25 == null ? "–" : `${days(s.p25)} to ${days(s.p75)}`}</td>
                <td className="num">{s.perUnit == null ? "–" : s.perUnit.toFixed(0)}</td>
                <td className="num">{s.medianQty}</td>
                <td className="num">{s.oldBuyers >= 20 ? fmt(rate(s.rebuy180, s.oldBuyers), "pct") : "–"}</td>
                <td className="num">{days(s.nextAny)}</td>
              </tr>
            ))}
            {!stats.length && <tr><td colSpan={9} className="muted">No product has 20 customers yet in the selected sales channels.</td></tr>}
          </tbody>
        </DataTable>
      </Panel>

      {due ? (
        <Panel title={`Customers due to reorder (${fmt(due.length, "int")}${due.length >= 500 ? ", first 500" : ""})`}
          right={<Seg label="Due within" options={[["7", "Next 7 days"], ["14", "Next 14 days"], ["30", "Next 30 days"]]} on={String(ahead)} href={(v) => `/customers/reorder${qs(f, { ...keep, ahead: v === "14" ? null : v })}`} />}>
          <MoreRows><DataTable className="wide">
            <thead><tr><th className="sel-cell"><SelectAll kind="customer" ids={due.map((d) => d.customerId)} label="Tick every customer shown" /></th><th>Customer</th><th>Product</th><th>Last bought</th><th className="num">Qty</th><th className="num">Usual days</th><th>Due</th><th>Ordered since</th><th className="num">Other products due</th></tr></thead>
            <tbody>
              {due.map((d) => {
                const left = Math.round((d.dueAt.getTime() - now) / DAY);
                return (
                  <tr key={d.customerId}>
                    <td className="sel-cell"><SelectBox kind="customer" id={d.customerId} label={`Tick customer ${d.customerId}`} /></td>
                    <td><Link className="rec-link rec-id" href={`/customers/${d.customerId}${qs(f, {})}`}>{d.customerId}</Link>{!d.emailHash && <span className="muted ml-2 text-xs" title="No email on the Shopify customer, so an email reminder cannot reach them">no email</span>}</td>
                    <td className="max-w-[18rem] truncate"><Link className="rec-link" href={productHref({ title: d.title })}>{d.title}</Link></td>
                    <td>{day(d.lastBought)}</td>
                    <td className="num">{d.qty}</td>
                    <td className="num">{Math.round(d.typicalDays)}</td>
                    <td className={left < 0 ? "text-[var(--st-serious)]" : undefined}>{left === 0 ? "today" : left > 0 ? `in ${left} days` : `${-left} days ago`}</td>
                    <td className="muted">{d.orderedSince ? `yes, ${day(d.lastOrderAny)}` : "no"}</td>
                    <td className="num">{d.otherDue || ""}</td>
                  </tr>
                );
              })}
              {!due.length && <tr><td colSpan={9} className="muted">Nobody is due in this window.</td></tr>}
            </tbody>
          </DataTable></MoreRows>
        </Panel>
      ) : (
        <Note>The list of customers due to reorder needs a signed-in browser. <a href="/signin" className="underline">Sign in</a></Note>
      )}

      <Note>
        <b>How this is worked out.</b> A purchase is an order that was not cancelled with the product in it at a price above $0, on the selected sales channels.
        Days to reorder is the median number of days from one purchase of a product to the same customer&apos;s next purchase of it; gaps under 2 days are left out as top-ups.
        It only counts customers who did come back, so it says how long the product lasted for them. Products with fewer than 20 reorders seen are greyed out and not used for the due list.
        A customer is due when their last purchase of a product plus that product&apos;s days to reorder falls in the next {ahead} days or in the last 30; each customer shows once, for the product due soonest.
        Bundles and multi-packs are separate products, so a 6-pack and a single bottle each have their own timing.
      </Note>
    </Shell>
  );
}

function median(v: number[]) {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
