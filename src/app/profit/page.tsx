import Link from "next/link";
import { vs } from "@/components/Card";
import { PageTitle } from "@/components/PageTitle";
import { Panel } from "@/components/Panel";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { TrendChart } from "@/components/TrendChart";
import { Statement } from "@/components/profit/Statement";
import { DataTable, TableNote } from "@/components/ui/DataTable";
import { InfoTip } from "@/components/ui/InfoTip";
import { TableTools } from "@/components/ui/TableTools";
import { fmtMonth, fmtRange } from "@/lib/days";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { profitByMonth, profitBySalesChannel, profitReport } from "@/lib/profit";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const pct = (a: number, b: number) => (b > 0 ? fmt(a / b, "pct") : "–");

const MONTH_COLS = ["Month", "Orders", "Net sales", "Shipping charged", "Product cost", "Shipping cost", "Fees", "Ad spend", "Expenses", "Net profit", "Net margin"];
const CHANNEL_COLS = ["Sales channel", "Orders", "Net sales", "Shipping charged", "Product cost", "Shipping cost", "Fees", "Before ads", "Share of net sales"];

export default async function ProfitPage({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const [cur, prev, months, channels] = await Promise.all([
    profitReport(f.range, f.channels), f.compareRange ? profitReport(f.compareRange, f.channels) : null,
    profitByMonth(f.range.to, f.channels), profitBySalesChannel(f.range, f.channels),
  ]);
  const margin = (p: typeof cur) => (p.netSales ? p.netProfit / p.netSales : 0), perOrder = (p: typeof cur) => (p.orders ? p.netProfit / p.orders : 0);
  const sum = (k: "orders" | "netSales" | "shippingCharged" | "cogs" | "shippingCost" | "paymentFees" | "channelFees" | "beforeAds") => channels.reduce((t, c) => t + c[k], 0);
  return (
    <Shell path="/profit" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Profit</PageTitle>
        <span className="muted text-sm">{fmtRange(f.range)}</span>
      </div>

      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Stat label="Net sales" v={fmt(cur.netSales, "money")} info="netSales" vs={vs(cur.netSales, prev?.netSales, "money")} />
        <Stat label="Gross profit" v={fmt(cur.grossProfit, "money")} info="grossProfit" vs={vs(cur.grossProfit, prev?.grossProfit, "money")} />
        <Stat label="Net profit" v={fmt(cur.netProfit, "money")} info="netProfit" vs={vs(cur.netProfit, prev?.netProfit, "money")} />
        <Stat label="Net margin" v={cur.netSales ? fmt(margin(cur), "pct") : "–"} info="netMargin" vs={cur.netSales && prev?.netSales ? vs(margin(cur), margin(prev), "pct") : undefined} />
        <Stat label="Net profit per order" v={cur.orders ? fmt(perOrder(cur), "money") : "–"} info="profitPerOrder" vs={cur.orders && prev?.orders ? vs(perOrder(cur), perOrder(prev), "money") : undefined} />
      </section>

      {cur.uncostedOrders > 0 && (
        <p className="banner warn">
          <span>{fmt(cur.uncostedOrders, "int")} {cur.uncostedOrders === 1 ? "order has" : "orders have"} a product with no cost in Inventory Hub ({fmt(cur.uncostedSales, "money")} of net sales), so profit reads higher than it is. <Link className="ui-link" href="/costs">See which products</Link></span>
        </p>
      )}

      <Panel title="From sales to net profit"><Statement cur={cur} prev={prev} prevLabel={f.compareRange ? fmtRange(f.compareRange) : null} keep={qs(f)} /></Panel>

      {months.length > 0 && <Panel title={<>By month<span className="muted ml-2 font-normal">up to 12 months</span></>} infoText="Whole months, whatever dates are picked at the top. This month runs up to today."
        right={<TableTools table="profit-months" name="Profit by month" cols={MONTH_COLS} />}>
        {months.length > 1 && <div className="p-3.5"><TrendChart height={220} data={[...months].reverse().map((m) => ({ day: fmtMonth(m.month), net: m.netSales, profit: m.netProfit }))}
          series={[{ key: "net", label: "Net sales", color: "var(--series-1)" }, { key: "profit", label: "Net profit", color: "var(--series-2)" }]} /></div>}
        <DataTable id="profit-months" className="wide">
          <thead><tr><th>Month</th><th className="num">Orders<InfoTip term="orders" /></th><th className="num">Net sales<InfoTip term="netSales" /></th><th className="num">Shipping charged<InfoTip term="shippingCharged" /></th><th className="num">Product cost<InfoTip term="cogs" /></th><th className="num">Shipping cost<InfoTip term="shippingCost" /></th><th className="num">Fees<InfoTip term="sellingFees" /></th><th className="num">Ad spend<InfoTip term="adSpend" /></th><th className="num">Expenses<InfoTip term="expenses" /></th><th className="num">Net profit<InfoTip term="netProfit" /></th><th className="num">Net margin<InfoTip term="netMargin" /></th></tr></thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td data-sort={m.month}><Link className="rec-link" href={`/profit${qs(f, { range: "custom", from: m.from, to: m.to })}`}>{fmtMonth(m.month)}</Link>{m.partial && <span className="muted ml-1.5 text-xs">so far</span>}</td>
                <td className="num">{fmt(m.orders, "int")}</td><td className="num">{fmt(m.netSales, "money")}</td><td className="num">{fmt(m.shippingCharged, "money")}</td><td className="num">{fmt(m.cogs, "money")}</td><td className="num">{fmt(m.shippingCost, "money")}</td>
                <td className="num">{fmt(m.fees, "money")}</td><td className="num">{fmt(m.adSpend, "money")}</td><td className="num">{fmt(m.expenses, "money")}</td><td className="num font-semibold">{fmt(m.netProfit, "money")}</td><td className="num">{pct(m.netProfit, m.netSales)}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </Panel>}

      <Panel title="By sales channel" right={channels.length > 0 && <TableTools table="profit-channels" name="Profit by sales channel" cols={CHANNEL_COLS} />}>
        {!channels.length ? <p className="muted p-3.5 text-sm">No sales in these dates.</p> : (
          <DataTable id="profit-channels" className="wide">
            <thead><tr><th>Sales channel</th><th className="num">Orders<InfoTip term="orders" /></th><th className="num">Net sales<InfoTip term="netSales" /></th><th className="num">Shipping charged<InfoTip term="shippingCharged" /></th><th className="num">Product cost<InfoTip term="cogs" /></th><th className="num">Shipping cost<InfoTip term="shippingCost" /></th><th className="num">Fees<InfoTip term="sellingFees" /></th><th className="num">Before ads<InfoTip term="cmBeforeAds" /></th><th className="num">Share of net sales<InfoTip label="Share of net sales" text="Contribution before ads ÷ net sales." /></th></tr></thead>
            <tbody>
              {channels.map((c) => (
                <tr key={c.key}>
                  <td>{c.name}</td><td className="num">{fmt(c.orders, "int")}</td><td className="num">{fmt(c.netSales, "money")}</td><td className="num">{fmt(c.shippingCharged, "money")}</td><td className="num">{fmt(c.cogs, "money")}</td>
                  <td className="num">{fmt(c.shippingCost, "money")}</td><td className="num">{fmt(c.paymentFees + c.channelFees, "money")}</td><td className="num font-semibold">{fmt(c.beforeAds, "money")}</td><td className="num">{pct(c.beforeAds, c.netSales)}</td>
                </tr>
              ))}
            </tbody>
            {channels.length > 1 && <tfoot><tr>
              <td>Total</td><td className="num">{fmt(sum("orders"), "int")}</td><td className="num">{fmt(sum("netSales"), "money")}</td><td className="num">{fmt(sum("shippingCharged"), "money")}</td><td className="num">{fmt(sum("cogs"), "money")}</td>
              <td className="num">{fmt(sum("shippingCost"), "money")}</td><td className="num">{fmt(sum("paymentFees") + sum("channelFees"), "money")}</td><td className="num">{fmt(sum("beforeAds"), "money")}</td><td className="num">{pct(sum("beforeAds"), sum("netSales"))}</td>
            </tr></tfoot>}
          </DataTable>
        )}
        <TableNote>Ads and expenses are paid for the whole business, so this table stops before them. Its total is the &quot;Contribution before ads&quot; line above.</TableNote>
      </Panel>
    </Shell>
  );
}
