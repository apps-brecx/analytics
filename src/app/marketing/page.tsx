import { CellBar, DataTable, TableNote } from "@/components/ui/DataTable";
import { TableTools } from "@/components/ui/TableTools";
import Link from "next/link";
import { ModelPick } from "@/components/ui/ModelPick";
import { Shell } from "@/components/Shell";
import { Panel } from "@/components/Panel";
import { MODEL_LABELS } from "@/lib/attribution";
import { getFilters, qs } from "@/lib/filters";
import { fmt, fmtCredit } from "@/lib/format";
import { allChannels } from "@/lib/marketing";
import { usd } from "@/lib/search";
import { InfoTip } from "@/components/ui/InfoTip";
import { Delta, type Good } from "@/components/Card";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const rate = (a: number, b: number) => (b ? a / b : 0);

export default async function Channels({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const [cur, prevRows] = await Promise.all([
    allChannels({ range: f.range, channels: f.channels, model: f.model, window: f.window }),
    f.compareRange ? allChannels({ range: f.compareRange, channels: f.channels, model: f.model, window: f.window }) : null,
  ]);
  const rows = cur.sort((a, b) => b.spend - a.spend || b.revenue - a.revenue);
  const keep = qs(f, {}), most = Math.max(0, ...rows.map((r) => r.revenue));
  const total = (list: typeof rows) => list.reduce((s, r) => ({ spend: s.spend + r.spend, revenue: s.revenue + r.revenue, orders: s.orders + r.orders, newOrders: s.newOrders + r.newOrders, visits: s.visits + r.visits }), { spend: 0, revenue: 0, orders: 0, newOrders: 0, visits: 0 });
  const tot = total(rows);
  // The comparison dates, by channel and in total: each number shows its change underneath, as on Home.
  const prevOf = new Map((prevRows ?? []).map((r) => [r.page.slug, r]));
  const pt = prevRows ? total(prevRows) : null;
  // Nothing to compare with (nothing in the comparison dates) shows no line rather than "n/a" in every cell.
  const Chg = ({ v, p, good = "up" }: { v: number; p: number | null | undefined; good?: Good }) => (prevRows && p ? <div className="cell-chg"><Delta value={v} prev={p} good={good} /></div> : null);
  return (
    <Shell path="/marketing" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Marketing channels</h1>
        <span className="muted text-sm">{fmtRange(f.range)} · {MODEL_LABELS[f.model]}, {f.window}-day window</span>
      </div>
      <Panel title="Every marketing channel" infoText="Each channel's spend, visits and the share of real orders the model picked at the top gives it. Orders and new customers can be fractions: an order shared by two channels counts half for each." right={<><TableTools table="mkt-channels" name="Marketing channels" cols={["Channel", "Spend", "Visits", "Orders", "New customers", "Cost per new customer", "Sales", "ROAS", "Platform says", "Profit after ads"]} change={prevRows ? "on" : undefined} /><ModelPick value={f.model} /></>}>
        <DataTable className="wide" id="mkt-channels">
          <thead><tr>
            <th>Channel</th><th className="num" data-sort-start="desc"><InfoTip term="spend" />Spend</th><th className="num"><InfoTip term="visits" />Visits</th><th className="num"><InfoTip term="creditedOrders" />Orders</th><th className="num"><InfoTip term="newOrdersCredited" />New customers</th><th className="num"><InfoTip term="costPerNewCustomer" />Cost per new customer</th>
            <th className="num"><InfoTip term="creditedRevenue" />Sales</th><th className="num"><InfoTip term="roas" />ROAS</th><th className="num"><InfoTip term="platformClaim" />Platform says</th><th className="num"><InfoTip term="profitAfterAds" />Profit after ads</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => {
              const p = prevOf.get(r.page.slug);
              return (
                <tr key={r.page.slug}>
                  <td><Link className="rec-link" href={`/marketing/${r.page.slug}${keep}`}>{r.page.label}</Link></td>
                  <td className="num">{r.spend ? <>{fmt(r.spend, "money")}<Chg v={r.spend} p={p?.spend} good="neutral" /></> : <span className="muted">–</span>}</td>
                  <td className="num">{fmt(r.visits, "int")}<Chg v={r.visits} p={p?.visits} /></td>
                  <td className="num">{fmtCredit(r.orders)}<Chg v={r.orders} p={p?.orders} /></td>
                  <td className="num">{fmtCredit(r.newOrders)}<Chg v={r.newOrders} p={p?.newOrders} /></td>
                  <td className="num">{r.spend && r.newOrders >= 0.5 ? <>{usd(r.spend / r.newOrders)}{p?.spend && p.newOrders >= 0.5 ? <Chg v={r.spend / r.newOrders} p={p.spend / p.newOrders} good="down" /> : null}</> : "–"}</td>
                  <td className="num">{fmt(r.revenue, "money")}<Chg v={r.revenue} p={p?.revenue} /><CellBar value={r.revenue} max={most} /></td>
                  <td className="num">{r.spend ? <>{fmt(rate(r.revenue, r.spend), "ratio")}{p?.spend ? <Chg v={rate(r.revenue, r.spend)} p={rate(p.revenue, p.spend)} /> : null}</> : "–"}</td>
                  <td className="num">{r.platValue ? fmt(r.platValue, "money") : <span className="muted">–</span>}</td>
                  <td className="num">{fmt(r.profit - r.spend, "money")}<Chg v={r.profit - r.spend} p={p ? p.profit - p.spend : null} /></td>
                </tr>
              );
            })}
            <tr className="font-medium">
              <td>Total</td><td className="num">{fmt(tot.spend, "money")}<Chg v={tot.spend} p={pt?.spend} good="neutral" /></td><td className="num">{fmt(tot.visits, "int")}<Chg v={tot.visits} p={pt?.visits} /></td><td className="num">{fmtCredit(tot.orders)}<Chg v={tot.orders} p={pt?.orders} /></td><td className="num">{fmtCredit(tot.newOrders)}<Chg v={tot.newOrders} p={pt?.newOrders} /></td>
              <td className="num">{tot.spend && tot.newOrders ? <>{usd(tot.spend / tot.newOrders)}{pt?.spend && pt.newOrders ? <Chg v={tot.spend / tot.newOrders} p={pt.spend / pt.newOrders} good="down" /> : null}</> : "–"}</td><td className="num">{fmt(tot.revenue, "money")}<Chg v={tot.revenue} p={pt?.revenue} /></td><td className="num">{tot.spend ? <>{fmt(rate(tot.revenue, tot.spend), "ratio")}{pt?.spend ? <Chg v={rate(tot.revenue, tot.spend)} p={rate(pt.revenue, pt.spend)} /> : null}</> : "–"}</td><td /><td />
            </tr>
          </tbody>
        </DataTable>
        <TableNote>Click a channel to see its campaigns, partners, and every order it brought in. Sales splits every order across the channels that led to it, so the column adds up to real sales. Platform says = what Meta, Google or Klaviyo report for themselves, which overlaps.</TableNote>
      </Panel>
    </Shell>
  );
}
