import Link from "next/link";
import { Shell } from "@/components/Shell";
import { Panel } from "@/components/Panel";
import { MODEL_LABELS } from "@/lib/attribution";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { allChannels } from "@/lib/marketing";
import { usd } from "@/lib/search";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const rate = (a: number, b: number) => (b ? a / b : 0);

export default async function Channels({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const rows = (await allChannels({ range: f.range, channels: f.channels, model: f.model, window: f.window })).sort((a, b) => b.spend - a.spend || b.revenue - a.revenue);
  const keep = qs(f, {});
  const tot = rows.reduce((s, r) => ({ spend: s.spend + r.spend, revenue: s.revenue + r.revenue, orders: s.orders + r.orders, newOrders: s.newOrders + r.newOrders, visits: s.visits + r.visits }), { spend: 0, revenue: 0, orders: 0, newOrders: 0, visits: 0 });
  return (
    <Shell path="/marketing" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Channels</h1>
        <span className="muted text-sm">{f.range.from} to {f.range.to} · {MODEL_LABELS[f.model]}, {f.window}-day window</span>
      </div>
      <Panel title="Every marketing channel" right={<span>Click a channel to see its campaigns, partners, and every order it brought in.</span>}>
        <table className="data">
          <thead><tr>
            <th>Channel</th><th className="num">Spend</th><th className="num">Visits</th><th className="num">Orders</th><th className="num">New cust.</th><th className="num">Cost / new cust.</th>
            <th className="num">Sales (ours)</th><th className="num">ROAS (ours)</th><th className="num">Platform says</th><th className="num">Profit after spend</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.page.slug}>
                <td><Link className="rec-link" href={`/marketing/${r.page.slug}${keep}`}>{r.page.label}</Link></td>
                <td className="num">{r.spend ? fmt(r.spend, "money") : <span className="muted">–</span>}</td>
                <td className="num">{fmt(r.visits, "int")}</td>
                <td className="num">{r.orders.toFixed(1)}</td>
                <td className="num">{r.newOrders.toFixed(1)}</td>
                <td className="num">{r.spend && r.newOrders >= 0.5 ? usd(r.spend / r.newOrders) : "–"}</td>
                <td className="num">{fmt(r.revenue, "money")}</td>
                <td className="num">{r.spend ? fmt(rate(r.revenue, r.spend), "ratio") : "–"}</td>
                <td className="num">{r.platValue ? fmt(r.platValue, "money") : <span className="muted">–</span>}</td>
                <td className="num">{fmt(r.profit - r.spend, "money")}</td>
              </tr>
            ))}
            <tr className="font-medium">
              <td>Total</td><td className="num">{fmt(tot.spend, "money")}</td><td className="num">{fmt(tot.visits, "int")}</td><td className="num">{tot.orders.toFixed(1)}</td><td className="num">{tot.newOrders.toFixed(1)}</td>
              <td className="num">{tot.spend && tot.newOrders ? usd(tot.spend / tot.newOrders) : "–"}</td><td className="num">{fmt(tot.revenue, "money")}</td><td className="num">{tot.spend ? fmt(rate(tot.revenue, tot.spend), "ratio") : "–"}</td><td /><td />
            </tr>
          </tbody>
        </table>
      </Panel>
      <p className="muted text-xs">Sales (ours) splits every order across the channels that led to it, so the column adds up to real sales. Platform says = what Meta, Google or Klaviyo report for themselves, which overlaps.</p>
    </Shell>
  );
}
