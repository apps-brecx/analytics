import Link from "next/link";
import { Delta, type Good } from "@/components/Card";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Panel } from "@/components/Panel";
import { CellBar, DataTable } from "@/components/ui/DataTable";
import { InfoTip } from "@/components/ui/InfoTip";
import { ModelPick } from "@/components/ui/ModelPick";
import { TableTools } from "@/components/ui/TableTools";
import { OVERLAPPING_MODELS } from "@/lib/attribution";
import { PARTIAL_CLAIM, type AttrRow } from "@/lib/attribution-report";
import { channelLabel } from "@/lib/channels";
import { fmt, fmtCredit } from "@/lib/format";
import type { TermKey } from "@/lib/glossary";
import type { ChannelRow, ChannelSales } from "@/lib/home-overview";
import { ChannelRowsMore } from "./ChannelRowsMore";

const ID = "home-channels", FEW = 7;
type Num = "spend" | "orders" | "newOrders" | "revenue" | "newRevenue" | "profit" | "platValue" | "visits";
type Fig = Pick<AttrRow, Exclude<Num, "visits">> & { visits: number };
type Col = {
  name: string; term?: TermKey; text?: string; off?: boolean;
  /** The number, or null for a dash. `sum` = every channel together. */
  v: (r: Fig, sum: Fig) => number | null; show: (v: number) => string;
  /** Which way is good; left out when the change isn't shown. */
  good?: Good;
};
const div = (a: number, b: number) => (b ? a / b : null), some = (v: number) => v || null;
const money = (v: number) => fmt(v, "money"), int = (v: number) => fmt(v, "int"), ratio = (v: number) => fmt(v, "ratio"), pct = (v: number) => fmt(v, "pct");

const SALES: Col = { name: "Sales", term: "creditedRevenue", v: (r) => some(r.revenue), show: money, good: "up" };
const SHARE: Col = { name: "% of sales", text: "This channel's part of all sales in the dates at the top.", v: (r, s) => (r.revenue ? div(r.revenue, s.revenue) : null), show: pct };
const REST: Col[] = [
  { name: "Orders", term: "creditedOrders", v: (r) => some(r.orders), show: fmtCredit, good: "up" },
  { name: "ROAS", term: "roas", v: (r) => div(r.revenue, r.spend), show: ratio, good: "up" },
  { name: "Spend", term: "spend", v: (r) => some(r.spend), show: money, good: "neutral" },
  { name: "Profit after ads", term: "profitAfterAds", v: (r) => r.profit - r.spend, show: money, good: "up" },
  { name: "Average order", text: "Sales ÷ orders, both as credited to this channel.", v: (r) => div(r.revenue, r.orders), show: money },
  { name: "New customers", term: "newOrdersCredited", v: (r) => some(r.newOrders), show: fmtCredit, good: "up" },
  { name: "Cost per order", term: "cpa", v: (r) => (r.spend ? div(r.spend, r.orders) : null), show: money },
  { name: "Cost per new customer", term: "ncCpa", v: (r) => (r.spend ? div(r.spend, r.newOrders) : null), show: money },
  { name: "New-customer ROAS", term: "ncRoas", off: true, v: (r) => div(r.newRevenue, r.spend), show: ratio },
  { name: "Visits", term: "visits", v: (r) => some(r.visits), show: int, good: "up" },
];
const CLAIM = ["Platform says", "Over-claim"];

const ZERO: Fig = { spend: 0, orders: 0, newOrders: 0, revenue: 0, newRevenue: 0, profit: 0, platValue: 0, visits: 0 };
const add = (rows: Fig[]): Fig => rows.reduce((s, r) => Object.fromEntries((Object.keys(ZERO) as Num[]).map((k) => [k, s[k] + r[k]])) as Fig, ZERO);

/** Home's "Sales by channel": one row per marketing channel with everything that says how it is doing. */
export function ChannelsPanel({ data, keep, model }: { data: ChannelSales; keep: string; model: string }) {
  const { rows, was, today } = data, sum = add(rows), before = new Map((was ?? []).map((r) => [r.channel, r])), max = Math.max(0, ...rows.map((r) => r.revenue));
  const day = today && Object.values(today).reduce((a, b) => a + b, 0);
  const cols = [SALES, SHARE, ...REST];
  const names = ["Channel", "Sales", "% of sales", ...(today ? ["% of sales today"] : []), ...REST.map((c) => c.name), ...CLAIM];
  const cell = (c: Col, r: Fig, all: Fig, p?: ChannelRow) => {
    const v = c.v(r, all), b = p && c.good ? c.v(p, all) : null;
    return v == null ? "–" : <>{c.show(v)}{b != null && b !== 0 && <span className="cell-chg"><Delta value={v} prev={b} good={c.good} /></span>}</>;
  };
  const todayCell = (v: number) => (day ? pct(v / day) : "–");
  const head = (c: Col) => <th key={c.name} className="num" data-sort-start={c === SALES ? "desc" : undefined}><InfoTip term={c.term} text={c.text} />{c.name}</th>;
  return (
    <Panel title="Sales by channel" infoText="Where each order came from, by the model picked. Orders and new customers can be fractions: an order shared by two channels counts half for each."
      right={<>{rows.length > 0 && <TableTools table={ID} name="Sales by channel" cols={names} off={REST.filter((c) => c.off).map((c) => c.name)} only="columns" />}<ModelPick value={model} /><Link className="link font-medium" href={`/marketing${keep}`}>All channels</Link></>}>
      {!rows.length ? <p className="muted px-4 py-3 text-sm">No sales or spend in these dates.</p> : (
        <ChannelRowsMore few={FEW} count={rows.length} note={<>
          Sales are net sales of the orders placed in these dates. {(OVERLAPPING_MODELS as readonly string[]).includes(model) ? "This model gives the whole order to every channel the customer clicked, so channels add up to more than real sales. " : "Every order counts once, so the channels add up to real sales. "}
          Profit after ads = those sales minus product cost, shipping, fees and the spend. It can differ a little from the Profit tile, which also counts refunds of older orders.
          Platform says = what Meta, Google or TikTok say they sold; over-claim is that against our number.
        </>}>
          <DataTable className="wide" id={ID}>
            <thead><tr><th>Channel</th>{head(SALES)}{head(SHARE)}{today && <th className="num"><InfoTip text="This channel's part of today's sales so far, whatever dates are picked at the top." />% of sales today</th>}{REST.map(head)}
              <th className="num"><InfoTip term="platformClaim" />Platform says</th><th className="num"><InfoTip term="overClaim" />Over-claim</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const p = before.get(r.channel), partial = PARTIAL_CLAIM[r.channel];
                return (
                  <tr key={r.channel}>
                    <td className="max-w-[14rem] truncate" title={channelLabel(r.channel)}><ChannelLink channel={r.channel} keep={keep} /></td>
                    {cols.map((c) => <td key={c.name} className="num">{cell(c, r, sum, p)}{c === SALES && r.revenue > 0 && <CellBar value={r.revenue} max={max} />}</td>).flatMap((td, i) => (i === 1 && today ? [td, <td key="today" className="num">{today[r.channel] ? todayCell(today[r.channel]) : "–"}</td>] : [td]))}
                    <td className="num" title={partial}>{r.platValue ? <>{money(r.platValue)}{partial && <span className="muted block text-xs">Klaviyo only</span>}</> : "–"}</td>
                    <td className="num">{r.platValue && r.revenue && !partial ? ratio(r.platValue / r.revenue) : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
            {rows.length > 1 && <tfoot><tr>
              <td>Total</td>
              {cols.map((c) => <td key={c.name} className="num">{cell(c, sum, sum)}</td>).flatMap((td, i) => (i === 1 && today ? [td, <td key="today" className="num">{day ? "100.0%" : "–"}</td>] : [td]))}
              <td className="num" title="Platforms overlap: one order can be claimed by more than one">{sum.platValue ? money(sum.platValue) : "–"}</td><td className="num">–</td>
            </tr></tfoot>}
          </DataTable>
        </ChannelRowsMore>
      )}
    </Panel>
  );
}
