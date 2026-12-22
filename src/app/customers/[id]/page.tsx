import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import { safeDecode } from "@/lib/clean";
import Link from "next/link";
import { BackLink } from "@/components/back/BackLink";
import { AddToList } from "@/components/lists/AddToList";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import { channelHref } from "@/lib/marketing-links";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Facts, Locked, Tag } from "@/components/search/Bits";
import { Tile } from "@/components/site/Bits";
import { Journey, JOURNEY_SHOW, keepItem, type JourneyShow } from "@/components/customers/Journey";
import { Seg } from "@/components/customers/Tabs";
import { reorderStats } from "@/lib/reorder";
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
  const id = safeDecode(params.id);
  const d = /^[A-Za-z0-9_-]{1,40}$/.test(id) ? await customerDetail(id, f.model, f.window) : null;
  if (!d) notFound();
  const { customer: c, totals: t, orders } = d;
  const live = orders.filter((o) => !o.cancelledAt && !o.test);
  const gaps = live.slice(0, -1).map((o, i) => (o.processedAt.getTime() - live[i + 1].processedAt.getTime()) / DAY);
  const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  const sinceLast = t.last ? Math.floor((Date.now() - t.last.getTime()) / DAY) : null;
  const codes = [...new Set(orders.flatMap((o) => o.discountCodes))];
  const channels = [...new Set(orders.map((o) => o.channelName))];
  const sh = (Array.isArray(searchParams.show) ? searchParams.show[0] : searchParams.show) ?? "all";
  const show: JourneyShow = sh in JOURNEY_SHOW ? (sh as JourneyShow) : "all";
  const items = d.journey.items.filter((i) => keepItem(i, show));
  // When they are likely to buy each product again: last purchase + the product's usual days to reorder.
  const stats = new Map((await reorderStats(f.channels)).filter((s) => s.reliable && s.median != null).map((s) => [s.key, s]));
  const lastBuy = new Map<string, { title: string; at: Date }>();
  for (const i of d.journey.items) if (i.kind === "order" && !i.cancelled && !i.test) for (const l of d.lines.get(i.id) ?? []) if (!lastBuy.has(l.key)) lastBuy.set(l.key, { title: l.title, at: i.at });
  const nextBuys = [...lastBuy].flatMap(([k, v]) => { const s = stats.get(k); return s ? [{ title: v.title, at: v.at, due: new Date(v.at.getTime() + s.median! * DAY), days: s.median! }] : []; })
    .sort((a, b) => a.due.getTime() - b.due.getTime()).slice(0, 6);

  return (
    <Shell path="/customers" sp={searchParams}>
      <BackLink parent={["Customers", `/customers${qs(f, {})}`]} here={[c.firstName, c.lastName].filter(Boolean).join(" ") || c.email || `Customer ${c.id}`} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <PageTitle>{[c.firstName, c.lastName].filter(Boolean).join(" ") || c.email || <>Customer <span className="rec-id !text-[18px]">{c.id}</span></>}</PageTitle>
        <Tag>{t.orders > 1 ? "Repeat customer" : t.orders === 1 ? "One order" : "No orders"}</Tag>
        {d.place && <Tag>{d.place}</Tag>}
        {c.tags.map((g) => <Tag key={g}>{g}</Tag>)}
        <span className="ml-auto"><AddToList kind="customer" id={c.id} small /></span>
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Orders" infoText="Orders this customer placed that were not cancelled, on every sales channel, all time." value={fmt(t.orders, "int")} sub={t.first ? `first on ${dateShort(t.first)}` : undefined} />
        <Tile label="Lifetime net sales" info="lifetimeNet" value={usd(t.net)} sub={t.orders ? `${usd(t.net / t.orders)} per order` : undefined} />
        <Tile label="Lifetime profit" info="lifetimeProfit" value={usd(t.profit)} sub="before ad spend and overheads" />
        <Tile label="Items bought" infoText="Units on all their orders that were not cancelled. Below it, the total discount they got." value={fmt(t.units, "int")} sub={t.discounts ? `${usd(t.discounts)} in discounts` : "never used a discount"} />
        <Tile label="Last order" infoText="Days since their latest order. Below it, the average gap between their orders." value={sinceLast == null ? "–" : sinceLast === 0 ? "Today" : `${sinceLast} days ago`} sub={avgGap ? `orders every ${Math.round(avgGap)} days on average` : undefined} />
        <Tile label="First came from" info="firstCameFrom" value={d.firstChannel ? channelLabel(d.firstChannel) : "Unknown"} sub="credit on their first order" href={d.firstChannel ? channelHref(d.firstChannel) ?? undefined : undefined} />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">Orders</h2>
            <DataTable>
              <thead><tr><th className="sel-cell"><SelectAll kind="order" ids={orders.map((o) => o.id)} label="Tick every order shown" /></th><th>Order</th><th>Date</th><th>Sales channel</th><th className="num">Items</th><th className="num">Net sales</th><th className="num">Order profit (before ads)</th><th>Code</th></tr></thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="sel-cell"><SelectBox kind="order" id={o.id} label={`Tick order ${o.name}`} /></td>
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
            </DataTable>
            {orders.length >= 100 && <p className="muted mt-2 text-xs">Showing the latest 100 orders.</p>}
          </section>

          <section className="card flush min-w-0" id="journey">
            <div className="panel-head flex-wrap gap-2">
              <h2 className="section">Journey <span className="muted font-normal">· {[
                plural(d.journey.counts.orders, "order"), plural(d.journey.counts.visits + d.journey.counts.shopifyVisits, "visit"),
                plural(d.journey.counts.adClicks, "ad click"), plural(d.journey.counts.emailClicks, "email click"),
                plural(d.journey.items.filter((i) => keepItem(i, "recorded")).length, "recording"),
              ].join(" · ")}</span></h2>
              <Seg label="Show" options={Object.entries(JOURNEY_SHOW) as [string, string][]} on={show} href={(v) => `/customers/${c.id}${qs(f, { show: v === "all" ? null : v })}#journey`} />
            </div>
            {items.length > 0 && <div className="px-3 pt-2"><StripLegend /></div>}
            <Journey items={items} f={f} multiBrowser={d.visitorIds.length > 1} />
            {!items.length && <div className="muted p-4 text-sm">Nothing to show here.</div>}
            <p className="muted px-3 py-2 text-xs">
              Visits come from the site&apos;s own tracking (since Dec 9, 2026) on every browser linked to this customer, plus the visits Shopify recorded before each order, which go back further.
              An ad or email click is a visit that arrived from an ad or an email link. Email opens and emails that were not clicked are not shown.
              {d.journey.sessionsCapped ? " Showing the latest 150 tracked visits." : ""}{d.journey.ordersCapped ? " Showing the latest 200 orders." : ""}
            </p>
          </section>
        </div>

        <div className="space-y-6">
          {nextBuys.length > 0 && (
            <section className="card overflow-x-auto p-4">
              <h2 className="section mb-2">When they usually run out</h2>
              <DataTable>
                <thead><tr><th>Product</th><th>Last bought</th><th>Likely again</th></tr></thead>
                <tbody>
                  {nextBuys.map((x) => {
                    const left = Math.round((x.due.getTime() - Date.now()) / DAY);
                    return <tr key={x.title}><td className="max-w-[11rem] truncate">{x.title}</td><td>{dateShort(x.at)}</td><td className={left < 0 ? "text-[var(--st-serious)]" : undefined}>{left === 0 ? "today" : left > 0 ? `in ${left} days` : `${-left} days ago`}</td></tr>;
                  })}
                </tbody>
              </DataTable>
              <p className="muted mt-2 text-xs">Last purchase plus the usual days to reorder that product, from <Link className="rec-link" href={`/customers/reorder${qs(f, {})}`}>reorder timing</Link>.</p>
            </section>
          )}

          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">What they buy</h2>
            <DataTable>
              <thead><tr><th>Product</th><th className="num">Units</th><th className="num">Sales</th></tr></thead>
              <tbody>
                {d.items.map((x) => <tr key={x.title}><td className="max-w-[14rem] truncate"><Link className="rec-link" href={productHref({ productId: x.productId, sku: x.productId ? null : x.sku, title: x.title })}>{x.title}</Link></td><td className="num">{x.units}</td><td className="num">{usd(x.revenue)}</td></tr>)}
                {!d.items.length && <tr><td colSpan={3} className="muted">No paid items.</td></tr>}
              </tbody>
            </DataTable>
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
            <p className="muted mt-2 text-xs">Orders link by Shopify customer id. Browsers link by the visitor id on an order, and across devices by the email fingerprint. Name, email and phone come from Shopify and show only to signed-in browsers. Street addresses are not stored.</p>
          </section>
        </div>
      </div>
    </Shell>
  );
}

function plural(n: number, w: string) {
  return `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
}
