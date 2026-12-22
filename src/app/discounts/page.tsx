import Link from "next/link";
import { Delta, vs, type Good } from "@/components/Card";
import { PageTitle } from "@/components/PageTitle";
import { Panel } from "@/components/Panel";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { TrendChart } from "@/components/TrendChart";
import { CellBar, DataTable, TableNote } from "@/components/ui/DataTable";
import { InfoTip } from "@/components/ui/InfoTip";
import { TableTools } from "@/components/ui/TableTools";
import { fmtRange } from "@/lib/days";
import type { BuyerRow, PromoKind, PromoRow } from "@/lib/discount-math";
import { discountReport } from "@/lib/discounts";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { dailyStore, storeAgg } from "@/lib/metrics";
import type { Range } from "@/lib/tz";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const KIND: Record<PromoKind, string> = { code: "Code", automatic: "Automatic", shipping: "Free shipping", unnamed: "–" };
const COLS = ["Code or promotion", "Type", "Orders", "New customers", "Sales", "Discount given", "Discount rate", "Average order"];

export default async function DiscountsPage({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const read = async (r: Range) => {
    const [s, d] = await Promise.all([storeAgg(r, f.channels), discountReport(r, f.channels)]);
    const w = d.buyers.reduce((t, b) => ({ orders: t.orders + b.with.orders, paid: t.paid + b.with.paid, sales: t.sales + b.with.sales }), { orders: 0, paid: 0, sales: 0 });
    return { ...s, ...d, withOrders: w.orders, share: s.orders ? w.orders / s.orders : 0, rate: s.grossSales ? s.discounts / s.grossSales : 0, withAov: w.paid ? w.sales / w.paid : 0 };
  };
  const [cur, prev, days] = await Promise.all([read(f.range), f.compareRange ? read(f.compareRange) : null, dailyStore(f.range, f.channels)]);
  const was = new Map((prev?.rows ?? []).map((r) => [r.key, r]));
  const max = Math.max(0, ...cur.rows.map((r) => r.given));
  const Chg = ({ v, p, good }: { v: number; p: number | undefined; good?: Good }) => (p ? <span className="cell-chg"><Delta value={v} prev={p} good={good} /></span> : null);
  const ordersHref = (r: PromoRow) => { const q = new URLSearchParams(qs(f)); for (const n of r.names) q.append("promo", n); return `/orders?${q}`; };
  const aov = (x: { sales: number; paid: number }) => (x.paid ? fmt(x.sales / x.paid, "money") : "–");
  const all: BuyerRow[] = cur.buyers.filter((b) => b.orders || b.sales);
  const NAME = { new: "New", returning: "Returning" };

  return (
    <Shell path="/discounts" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Discounts</PageTitle>
        <span className="muted text-sm">{fmtRange(f.range)}</span>
      </div>

      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Stat label="Discounts given" v={fmt(cur.discounts, "money")} info="discounts" vs={vs(cur.discounts, prev?.discounts, "money", { good: "down" })} />
        <Stat label="Discount rate" v={cur.grossSales ? fmt(cur.rate, "pct") : "–"} info="discountRate" vs={cur.grossSales && prev?.grossSales ? vs(cur.rate, prev.rate, "pct", { good: "down" }) : undefined} />
        <Stat label="Orders with a discount" v={fmt(cur.withOrders, "int")} info="discountedOrders" vs={vs(cur.withOrders, prev?.withOrders, "int", { good: "neutral" })} />
        <Stat label="Share of orders" v={cur.orders ? fmt(cur.share, "pct") : "–"} info="discountedShare" vs={cur.orders && prev?.orders ? vs(cur.share, prev.share, "pct", { good: "neutral" }) : undefined} />
        <Stat label="Average order with a discount" v={cur.withAov ? fmt(cur.withAov, "money") : "–"} info="discountedAov" vs={cur.withAov && prev?.withAov ? vs(cur.withAov, prev.withAov, "money") : undefined} />
      </section>

      <Panel title={<>Every code and promotion<span className="muted ml-2 font-normal">{fmt(cur.rows.length, "int")}</span></>}
        right={cur.rows.length > 0 && <TableTools table="promos" name="Codes and promotions" cols={COLS} change={prev ? "on" : undefined} />}>
        {!cur.rows.length ? <p className="muted p-3.5 text-sm">No discounts used in these dates.</p> : (
          <DataTable id="promos" className="wide">
            <thead><tr><th>Code or promotion</th><th>Type</th><th className="num">Orders<InfoTip term="promoOrders" /></th><th className="num">New customers<InfoTip term="promoNew" /></th><th className="num">Sales<InfoTip term="promoSales" /></th><th className="num">Discount given<InfoTip term="promoGiven" /></th><th className="num">Discount rate<InfoTip term="promoRate" /></th><th className="num">Average order<InfoTip term="promoAov" /></th></tr></thead>
            <tbody>
              {cur.rows.map((r) => {
                const p = was.get(r.key), linked = r.kind !== "unnamed" && !r.name.includes(" + ");
                return (
                  <tr key={r.key}>
                    <td className="max-w-[22rem] truncate" title={r.name}>{linked ? <Link className="rec-link" href={ordersHref(r)}>{r.name}</Link> : r.name}</td>
                    <td>{KIND[r.kind]}</td>
                    <td className="num">{fmt(r.orders, "int")}<Chg v={r.orders} p={p?.orders} good="neutral" /></td>
                    <td className="num">{r.newOrders ? fmt(r.newOrders, "int") : "–"}</td>
                    <td className="num">{fmt(r.sales, "money")}<Chg v={r.sales} p={p?.sales} /></td>
                    <td className="num">{r.given ? <>{fmt(r.given, "money")}<Chg v={r.given} p={p?.given} good="down" /><CellBar value={r.given} max={max} /></> : "–"}</td>
                    <td className="num">{r.given && r.gross ? fmt(r.given / r.gross, "pct") : "–"}</td>
                    <td className="num">{aov(r)}</td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        )}
        <TableNote>
          Click a name for its orders. An order that used two promotions is counted under both, so orders and sales here can add up to more than the total. The discount given is split the way Shopify split it, so it is never counted twice.
          Free shipping comes off the shipping charge, not off products, so it shows orders but no discount amount.
          {Math.abs(cur.earlier) >= 0.01 && <> Another {fmt(cur.earlier, "money")} of discounts came from edits to orders placed before these dates.</>}
        </TableNote>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <Panel title="New and returning customers">
          <DataTable id="discount-buyers">
            <thead><tr><th>Customers</th><th className="num">Orders<InfoTip term="orders" /></th><th className="num">With a discount<InfoTip term="discountedShare" /></th><th className="num">Discount given<InfoTip term="discounts" /></th><th className="num">Average with<InfoTip term="discountedAov" /></th><th className="num">Average without<InfoTip term="fullPriceAov" /></th></tr></thead>
            <tbody>
              {all.map((b) => (
                <tr key={b.key}><td>{NAME[b.key]}</td><td className="num">{fmt(b.orders, "int")}</td><td className="num">{b.orders ? fmt(b.with.orders / b.orders, "pct") : "–"}</td><td className="num">{fmt(b.with.given, "money")}</td><td className="num">{aov(b.with)}</td><td className="num">{aov(b.without)}</td></tr>
              ))}
              {!all.length && <tr><td colSpan={6} className="muted">No orders in these dates.</td></tr>}
            </tbody>
          </DataTable>
        </Panel>
        <Panel title="Discounts by day" info="discounts">
          <div className="p-3.5"><TrendChart height={220} data={days.map((d) => ({ day: d.day, given: d.discounts }))} series={[{ key: "given", label: "Discounts given", color: "var(--series-1)" }]} /></div>
        </Panel>
      </div>
    </Shell>
  );
}
