import Link from "next/link";
import { CellBar, DataTable } from "@/components/ui/DataTable";
import { InfoTip } from "@/components/ui/InfoTip";
import { Delta, type Good } from "@/components/Card";
import { ChannelLink } from "./ChannelLink";
import { channelLabel } from "@/lib/channels";
import { fmt, fmtCredit } from "@/lib/format";
import { PARTIAL_CLAIM, type AttrRow, type Level } from "@/lib/attribution-report";

export const channelCols = (level: Level) => [level === "channel" ? "Channel" : "Name", "Spend", ...(level === "channel" ? ["Visits"] : []), "Orders", "New customers", "Sales", "ROAS", "New-customer ROAS", "Cost per order", "Cost per new customer", "Profit after ads", "Platform says", "Over-claim", "CTR"];
/** Turned on from the table's Columns button. */
export const CHANNEL_COLS_OFF = ["New-customer ROAS", "Cost per order", "Over-claim", "CTR"];
export const channelTableId = (level: Level) => (level === "channel" ? "mkt-channels" : `mkt-${level}`);
/** A row, plus the visits the channel brought (whole channels only: visits aren't split by ad here). */
export type ChannelRow = AttrRow & { visits?: number };

export function ChannelTable({ rows, prev, level, drill, keep }: { rows: ChannelRow[]; prev: ChannelRow[] | null; level: Level; drill: (r: ChannelRow) => string | null; keep: string }) {
  if (!rows.length) return <p className="muted text-sm">Nothing yet for these dates. Attribution runs nightly once orders, pixel and ad data exist.</p>;
  const all = level === "channel";
  const max = Math.max(...rows.map((r) => r.revenue)), was = new Map((prev ?? []).map((r) => [r.key, r]));
  const sum = (k: "spend" | "orders" | "newOrders" | "revenue" | "newRevenue" | "profit" | "platValue" | "clicks" | "impressions") => rows.reduce((s, r) => s + r[k], 0);
  const t = { spend: sum("spend"), orders: sum("orders"), newOrders: sum("newOrders"), revenue: sum("revenue"), newRevenue: sum("newRevenue"), profit: sum("profit"), platValue: sum("platValue"), clicks: sum("clicks"), impressions: sum("impressions") };
  // Shown or hidden by the table's "Show change" button.
  const Chg = ({ v, p, good }: { v: number; p: number | undefined; good?: Good }) => (p ? <span className="cell-chg"><Delta value={v} prev={p} good={good} /></span> : null);
  return (
    <DataTable className="wide" id={channelTableId(level)}>
      <thead>
        <tr>
          <th>{level === "channel" ? "Channel" : "Name"}</th>
          <th className="num">Spend<InfoTip term="spend" /></th>{all && <th className="num">Visits<InfoTip term="visits" /></th>}<th className="num">Orders<InfoTip term="creditedOrders" /></th><th className="num">New customers<InfoTip term="newOrdersCredited" /></th><th className="num" data-sort-start={rows.every((r, i) => !i || rows[i - 1].revenue >= r.revenue) ? "desc" : undefined}>Sales<InfoTip term="creditedRevenue" /></th>
          <th className="num">ROAS<InfoTip term="roas" /></th><th className="num">New-customer ROAS<InfoTip term="ncRoas" /></th><th className="num">Cost per order<InfoTip term="cpa" /></th><th className="num">Cost per new customer<InfoTip term="ncCpa" /></th><th className="num">Profit after ads<InfoTip term="profitAfterAds" /></th>
          <th className="num">Platform says<InfoTip term="platformClaim" /></th><th className="num">Over-claim<InfoTip term="overClaim" /></th><th className="num">CTR<InfoTip term="ctr" /></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const href = drill(r), p = was.get(r.key);
          const name = level === "channel" ? channelLabel(r.channel) : r.name;
          return (
            <tr key={r.key}>
              <td className="max-w-[22rem] truncate" title={name}>
                {level === "channel" ? <ChannelLink channel={r.channel} keep={keep} /> : r.platform && r.key !== "(unknown)" && !r.name.startsWith(`${level} `) ? <Link href={`/ads/${encodeURIComponent(`${r.platform}:${level}:${r.key}`)}${keep}`} className="rec-link">{name}</Link> : name}
                {href && <Link href={href} data-aside="" className="tag ml-2 hover:underline">Campaigns</Link>}
                {r.status && r.status !== "ACTIVE" && r.status !== "ENABLED" && <span className="muted ml-1 text-xs">({r.status.toLowerCase()})</span>}
              </td>
              <td className="num">{r.spend ? <>{fmt(r.spend, "money")}<Chg v={r.spend} p={p?.spend} good="neutral" /></> : "–"}</td>
              {all && <td className="num">{r.visits ? <>{fmt(r.visits, "int")}<Chg v={r.visits} p={p?.visits} /></> : "–"}</td>}
              <td className="num">{r.orders ? <>{fmtCredit(r.orders)}<Chg v={r.orders} p={p?.orders} /></> : "–"}</td>
              <td className="num">{r.newOrders ? <>{fmtCredit(r.newOrders)}<Chg v={r.newOrders} p={p?.newOrders} /></> : "–"}</td>
              <td className="num">{r.revenue ? <>{fmt(r.revenue, "money")}<Chg v={r.revenue} p={p?.revenue} /><CellBar value={r.revenue} max={max} /></> : "–"}</td>
              <td className="num">{r.spend ? fmt(r.revenue / r.spend, "ratio") : "–"}</td>
              <td className="num">{r.spend ? fmt(r.newRevenue / r.spend, "ratio") : "–"}</td>
              <td className="num">{r.spend && r.orders ? fmt(r.spend / r.orders, "money") : "–"}</td>
              <td className="num">{r.spend && r.newOrders ? fmt(r.spend / r.newOrders, "money") : "–"}</td>
              <td className="num">{fmt(r.profit - r.spend, "money")}<Chg v={r.profit - r.spend} p={p && p.profit - p.spend} /></td>
              <td className="num">{r.platValue ? (PARTIAL_CLAIM[r.channel] ? <span title={PARTIAL_CLAIM[r.channel]}>{fmt(r.platValue, "money")}<span className="muted block text-xs">Klaviyo only</span></span> : fmt(r.platValue, "money")) : "–"}</td>
              <td className="num">{r.platValue && r.revenue && !PARTIAL_CLAIM[r.channel] ? fmt(r.platValue / r.revenue, "ratio") : "–"}</td>
              <td className="num">{r.impressions ? fmt(r.clicks / r.impressions, "pct") : "–"}</td>
            </tr>
          );
        })}
      </tbody>
      {rows.length > 1 && <tfoot><tr>
        <td>Total</td><td className="num">{t.spend ? fmt(t.spend, "money") : "–"}</td>{all && <td className="num">{fmt(rows.reduce((s, r) => s + (r.visits ?? 0), 0), "int")}</td>}<td className="num">{fmtCredit(t.orders)}</td><td className="num">{fmtCredit(t.newOrders)}</td><td className="num">{fmt(t.revenue, "money")}</td>
        <td className="num">{t.spend ? fmt(t.revenue / t.spend, "ratio") : "–"}</td><td className="num">{t.spend ? fmt(t.newRevenue / t.spend, "ratio") : "–"}</td><td className="num">{t.spend && t.orders ? fmt(t.spend / t.orders, "money") : "–"}</td><td className="num">{t.spend && t.newOrders ? fmt(t.spend / t.newOrders, "money") : "–"}</td>
        <td className="num">{fmt(t.profit - t.spend, "money")}</td><td className="num" title="Platforms overlap: one order can be claimed by more than one">{t.platValue ? fmt(t.platValue, "money") : "–"}</td><td className="num">–</td><td className="num">{t.impressions ? fmt(t.clicks / t.impressions, "pct") : "–"}</td>
      </tr></tfoot>}
    </DataTable>
  );
}
