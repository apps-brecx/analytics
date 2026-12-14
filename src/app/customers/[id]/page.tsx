import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Crumbs, Facts, Locked, Tag } from "@/components/search/Bits";
import { Tile } from "@/components/site/Bits";
import { SessionRow } from "@/components/site/SessionRow";
import { StripLegend } from "@/components/site/SessionStrip";
import { channelLabel } from "@/lib/channels";
import { ownerState } from "@/lib/connect/owner";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { customerDetail, orderProfit } from "@/lib/records";
import { dateShort, orderHref, productHref, usd } from "@/lib/search";
import { visitorName } from "@/lib/site/common";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const DAY = 86_400_000;

export default async function CustomerPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const f = await getFilters(searchParams);
  const { isOwner } = await ownerState();
  if (!isOwner) return <Shell path="/customers" sp={searchParams}><Locked what="Customers" /></Shell>;
  const id = decodeURIComponent(params.id);
  const d = /^[A-Za-z0-9_-]{1,40}$/.test(id) ? await customerDetail(id, f.model, f.window) : null;
  if (!d) notFound();
  const { customer: c, totals: t, orders } = d;
  const live = orders.filter((o) => !o.cancelledAt && !o.test);
  const gaps = live.slice(0, -1).map((o, i) => (o.processedAt.getTime() - live[i + 1].processedAt.getTime()) / DAY);
  const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  const sinceLast = t.last ? Math.floor((Date.now() - t.last.getTime()) / DAY) : null;
  const codes = [...new Set(orders.flatMap((o) => o.discountCodes))];
  const channels = [...new Set(orders.map((o) => o.channelName))];

  return (
    <Shell path="/customers" sp={searchParams}>
      <Crumbs items={[["Customers & LTV", `/customers${qs(f, {})}`], [`Customer ${c.id}`, null]]} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="page">{[c.firstName, c.lastName].filter(Boolean).join(" ") || c.email || <>Customer <span className="rec-id !text-[18px]">{c.id}</span></>}</h1>
        <Tag>{t.orders > 1 ? "Repeat customer" : t.orders === 1 ? "One order" : "No orders"}</Tag>
        {d.place && <Tag>{d.place}</Tag>}
        {c.tags.map((g) => <Tag key={g}>{g}</Tag>)}
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Orders" value={fmt(t.orders, "int")} sub={t.first ? `first on ${dateShort(t.first)}` : undefined} />
        <Tile label="Lifetime net sales" value={usd(t.net)} sub={t.orders ? `${usd(t.net / t.orders)} per order` : undefined} />
        <Tile label="Lifetime profit" value={usd(t.profit)} sub="before ad spend and overheads" />
        <Tile label="Items bought" value={fmt(t.units, "int")} sub={t.discounts ? `${usd(t.discounts)} in discounts` : "never used a discount"} />
        <Tile label="Last order" value={sinceLast == null ? "–" : sinceLast === 0 ? "Today" : `${sinceLast} days ago`} sub={avgGap ? `orders every ${Math.round(avgGap)} days on average` : undefined} />
        <Tile label="First came from" value={d.firstChannel ? channelLabel(d.firstChannel) : "Unknown"} sub="credit on their first order" />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Orders</h2>
            <table className="data">
              <thead><tr><th>Order</th><th>Date</th><th>Sales channel</th><th className="num">Items</th><th className="num">Net sales</th><th className="num">Profit</th><th>Code</th></tr></thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td><Link className="rec-link" href={orderHref(o.id)}>{o.name}</Link>{o.cancelledAt && <span className="muted ml-2 text-xs">cancelled</span>}{Number(o.returns) > 0 && <span className="muted ml-2 text-xs">refunded {usd(o.returns)}</span>}</td>
                    <td>{dateShort(o.processedAt)}</td>
                    <td>{o.channelName}</td>
                    <td className="num">{o.units}</td>
                    <td className="num">{usd(o.netSales)}</td>
                    <td className="num">{o.cogs == null ? "–" : usd(orderProfit(o))}</td>
                    <td className="rec-id">{o.discountCodes.join(", ") || "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {orders.length >= 100 && <p className="muted mt-2 text-xs">Showing the latest 100 orders.</p>}
          </section>

          <section className="card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
              <h2 className="section">Website visits{d.visits.sessions.length ? ` (latest ${d.visits.sessions.length})` : ""}</h2>
              {d.visits.sessions.length > 0 && <StripLegend />}
            </div>
            {d.visits.sessions.map((s) => <SessionRow key={s.id} s={s} strip={d.visits.strips.get(s.id) ?? []} href={`/site/sessions/${s.id}${qs(f, {})}`} showVisitor={d.visitorIds.length > 1} />)}
            {!d.visits.sessions.length && <div className="muted p-4 text-sm">No website visits are linked to this customer. Visits link once an order carries the pixel&apos;s visitor id, or the shopper types their email on the site.</div>}
          </section>
        </div>

        <div className="space-y-6">
          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">What they buy</h2>
            <table className="data">
              <thead><tr><th>Product</th><th className="num">Units</th><th className="num">Sales</th></tr></thead>
              <tbody>
                {d.items.map((x) => <tr key={x.title}><td className="max-w-[14rem] truncate"><Link className="rec-link" href={productHref({ productId: x.productId, sku: x.productId ? null : x.sku, title: x.title })}>{x.title}</Link></td><td className="num">{x.units}</td><td className="num">{usd(x.revenue)}</td></tr>)}
                {!d.items.length && <tr><td colSpan={3} className="muted">No paid items.</td></tr>}
              </tbody>
            </table>
          </section>

          <section className="card p-4">
            <h2 className="section mb-2">How this record is linked</h2>
            <Facts rows={[
              ["Name", [c.firstName, c.lastName].filter(Boolean).join(" ") || null],
              ["Email", c.email],
              ["Phone", c.phone],
              ["Shopify customer id", <span key="i" className="rec-id">{c.id}</span>],
              ["Email fingerprint", c.emailHash ? <span className="rec-id" title="SHA-256 of the email address, used to join browsers across devices.">{c.emailHash.slice(0, 12)}…</span> : "none"],
              ["Browsers seen", d.visitorIds.length ? d.visitorIds.slice(0, 4).map((v) => <Link key={v} className="rec-link ml-2" href={`/site/visitors/${v}`}>{visitorName(v)}</Link>) : "none"],
              ["Sales channels used", channels.join(", ") || null],
              ["Discount codes used", codes.length ? codes.join(", ") : null],
              ["Refunded", t.returns ? usd(t.returns) : null],
            ]} />
            <p className="muted mt-2 text-xs">Orders link by Shopify customer id. Browsers link by the visitor id on an order, and across devices by the email fingerprint. Name, email and phone come from Shopify and show only in the owner&apos;s browser. Street addresses are not stored.</p>
          </section>
        </div>
      </div>
    </Shell>
  );
}
