import { UrlText } from "@/components/url/UrlText";
import { PageHead } from "@/components/ui/PageHead";
import { DataTable } from "@/components/ui/DataTable";
import { safeDecode } from "@/lib/clean";
import { ModelPick } from "@/components/ui/ModelPick";
import Link from "next/link";
import { BackLink } from "@/components/back/BackLink";
import { AddToList } from "@/components/lists/AddToList";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Facts, Ledger, Locked, ShareBar, Tag } from "@/components/search/Bits";
import { Tile } from "@/components/site/Bits";
import { SessionRow } from "@/components/site/SessionRow";
import { StripLegend } from "@/components/site/SessionStrip";
import { channelLabel, classifyLanding } from "@/lib/channels";
import { ownerState } from "@/lib/connect/owner";
import { getFilters, qs } from "@/lib/filters";
import { fmt } from "@/lib/format";
import { livePayments, orderDetail, orderProfit } from "@/lib/records";
import { adHref, customerHref, dateShort, orderHref, productHref, usd } from "@/lib/search";
import { clock, visitorName } from "@/lib/site/common";
import { InfoTip } from "@/components/ui/InfoTip";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const words = (s: string | null | undefined) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, " ") : null);
const SHIP_SOURCE: Record<string, string> = { veeqo_api: "label price read from Veeqo", rule: "estimate from your shipping rule, no label found yet" };
/** Sales channels whose labels are not bought through FBM, so no label price ever comes. */
const NO_LABEL_PRICE = ["faire", "etsy"];
/** A visit that came from Google: through an ad (paid) or the free results (organic). */
const googleVisit = (s: { channel: string; source?: string | null }) => (s.channel === "google_paid" ? "paid" : s.channel === "organic_search" && /google/i.test(s.source ?? "") ? "organic" : null);
const ordinal = (k: number) => `${k}${k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] ?? "th"}`;

export default async function OrderPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const f = await getFilters(searchParams);
  const { isOwner } = await ownerState();
  if (!isOwner) return <Shell path="/search" sp={searchParams}><Locked what="Orders" /></Shell>;
  const id = safeDecode(params.id);
  const d = /^[A-Za-z0-9_-]{1,40}$/.test(id) ? await orderDetail(id, f.model, f.window) : null;
  if (!d) notFound();
  const { order: o, labels, credits, survey, customer, siblings, journey } = d;
  const N = (v: unknown) => Number(v ?? 0);
  const costed = o.cogs != null;
  const profit = orderProfit(o);
  const income = N(o.netSales) + N(o.shippingCharged);
  const costs = N(o.cogs) + N(o.shippingCost) + N(o.paymentFees) + N(o.channelFees);
  const shopify = o.landingSite ? classifyLanding({ url: o.landingSite, referrer: o.referringSite }) : null;
  const labelTotal = labels.reduce((a, l) => a + N(l.cost), 0);
  // Payments as Shopify records them (stored on each read; read live for rows stored before that).
  const pay = o.paidAmount != null ? { paidAmount: N(o.paidAmount), refundedAmount: N(o.refundedAmount), refundPending: N(o.refundPending), currentTotal: N(o.currentTotal), live: false }
    : await livePayments(o.id).then((p) => (p ? { paidAmount: N(p.paidAmount), refundedAmount: N(p.refundedAmount), refundPending: N(p.refundPending), currentTotal: N(p.currentTotal), live: true } : null));
  const refunded = pay ? pay.refundedAmount : o.refunds.reduce((a, r) => a + N(r.amount), 0);
  const pending = pay?.refundPending ?? 0;
  const netPay = pay ? Math.round((pay.paidAmount - pay.refundedAmount) * 100) / 100 : 0;
  // Shopify's sales report and its payments agree once an order has been re-read (a pending refund is offset by an adjustment).
  const stale = pay != null && Math.abs(netPay - N(o.totalSales)) >= 0.01;
  // A shipped order in a channel whose orders get a label price, with no price yet: its costs and profit are not final.
  const shipPending = o.shippingCost == null && !o.cancelledAt && !o.test && !NO_LABEL_PRICE.includes(o.channelKey);
  const shipped = o.fulfillmentStatus === "FULFILLED";
  const googled = journey.sessions.flatMap((s) => { const kind = googleVisit(s); return kind ? [{ s, kind }] : []; });
  const name = customer ? [customer.firstName, customer.lastName].filter(Boolean).join(" ") : "";

  return (
    <Shell path="/search" sp={searchParams}>
      <PageHead back={<BackLink parent={["Orders", "/orders"]} here={`Order ${o.name}`} />} title={<>Order {o.name}</>} sub={<>{clock(o.processedAt)}, {o.processedAt.getUTCFullYear()}</>} actions={<AddToList kind="order" id={o.id} />} tags={<>
        <Tag>{o.channelName}</Tag>
        {o.cancelledAt ? <Tag tone="bad">Cancelled {dateShort(o.cancelledAt)}</Tag> : <>{o.financialStatus && <Tag tone={/paid/i.test(o.financialStatus) && !/partially|un/i.test(o.financialStatus) ? "good" : undefined}>{words(o.financialStatus)}</Tag>}{o.fulfillmentStatus && <Tag>{words(o.fulfillmentStatus)}</Tag>}</>}
        {refunded > 0 && <Tag tone="warn">Refunded {usd(refunded)}</Tag>}
        {pending > 0 && <Tag tone="warn">Refund of {usd(pending)} pending</Tag>}
        {o.test && <Tag>Test order</Tag>}
        <Tag>{o.isFirstOrder ? "New customer" : `Returning customer, ${ordinal(o.customerOrderIndex)} order`}</Tag>
      </>} />

      <section className="kpis grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {pay ? (
          <>
            <Tile label="Customer paid" info="customerPaid" value={usd(pay.paidAmount)} sub={`${o.units} item${o.units === 1 ? "" : "s"}${N(o.discounts) ? `, after ${usd(o.discounts)} discount` : ""}${N(o.taxes) ? `, incl. ${usd(o.taxes)} tax` : ""}`} />
            <Tile label="Refunded" info="refunded" value={usd(pay.refundedAmount)} sub={pending > 0 ? `${usd(pending)} more is pending: Shopify has recorded the refund, the money has not gone back yet` : pay.refundedAmount > 0 ? "paid back to the customer" : "no refunds"} status={pending > 0 ? "warn" : null} statusLabel="Pending" />
            <Tile label="Net payment" info="netPayment" value={usd(netPay)} sub={pending > 0 ? `paid less refunded; ${usd(netPay - pending)} once the pending refund goes out` : "paid less refunded, as Shopify shows it"} />
          </>
        ) : (
          <>
            <Tile label="Total sales" info="totalSales" value={usd(o.totalSales)} sub="Shopify could not be reached for payments; sales-report figure" />
            <Tile label="Net sales" info="netSales" value={usd(o.netSales)} sub={N(o.discounts) ? `after ${usd(o.discounts)} discount` : "no discount"} />
            <Tile label="Refunded" info="refunded" value={usd(refunded)} sub="as stored" />
          </>
        )}
        <Tile label="Shipping cost" info="orderShipping" value={o.shippingCost != null ? usd(o.shippingCost) : shipPending ? (shipped ? "No price yet" : "Not shipped yet") : "None"}
          sub={`${o.shippingCost != null ? (o.shippingSource === "rule" ? "estimate from your shipping rule" : "label price") : shipPending ? "fills in by itself once the label is bought" : "no label price for this sales channel"}; customer paid ${usd(o.shippingCharged)}`} />
        <Tile label="Costs on this order" info="orderCosts" value={usd(costs)} sub={o.channelFees != null ? "product, shipping label, payment and marketplace fees" : "product, shipping label, payment fee"} />
        <Tile label="Order profit" info="orderProfit" value={usd(profit)} sub={costed ? `${income > 0 ? `${fmt(profit / income, "pct")} margin, ` : ""}before ad spend and overheads${shipPending ? ", shipping cost not in yet" : ""}` : "product cost missing"} status={!costed || o.uncostedLines > 0 || shipPending ? "warn" : profit < 0 ? "bad" : null} statusLabel={!costed || o.uncostedLines > 0 ? "Cost missing" : shipPending ? "Before shipping" : "Loss"} />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <section className="card overflow-x-auto p-4 xl:col-span-3">
          <h2 className="section mb-2">Items</h2>
          <DataTable className="wide">
            <thead><tr><th>Product</th><th>SKU</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Discount</th><th className="num">Sales</th><th className="num">Unit cost</th><th className="num">Cost</th><th className="num">Profit before ads</th><th className="num">Margin</th></tr></thead>
            <tbody>
              {o.lines.map((l) => {
                const sales = N(l.price) * l.quantity - N(l.discount), cost = l.unitCost == null ? null : N(l.unitCost) * (l.costQuantity ?? l.quantity);
                return (
                  <tr key={l.id}>
                    <td className="min-w-[10rem] max-w-[18rem]"><Link className="rec-link" href={`${productHref({ productId: l.productId && d.inCatalogue.has(l.productId) ? l.productId : null, sku: l.sku, title: l.title })}${""}`}>{l.title}</Link>{l.variant && l.variant !== "Default Title" && <span className="muted block text-xs">{l.variant}</span>}</td>
                    <td className="rec-id">{l.sku ?? "–"}</td>
                    <td className="num">{l.quantity}</td>
                    <td className="num">{usd(l.price)}</td>
                    <td className="num">{N(l.discount) ? usd(l.discount) : "–"}</td>
                    <td className="num">{usd(sales)}</td>
                    <td className="num">{l.unitCost == null ? (N(l.price) > 0 ? <span className="text-[var(--bad-text)]">missing</span> : "–") : usd(l.unitCost)}</td>
                    <td className="num">{cost == null ? "–" : usd(cost)}</td>
                    <td className="num">{cost == null ? "–" : usd(sales - cost)}</td>
                    <td className="num">{cost == null || sales <= 0 ? "–" : fmt((sales - cost) / sales, "pct")}</td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
          {o.uncostedLines > 0 && <p className="muted mt-2 text-xs">{o.uncostedLines} item{o.uncostedLines === 1 ? " has" : "s have"} no cost in Inventory Hub for this date, so profit here is overstated. Add the cost on the <Link href="/costs" className="rec-link">Costs</Link> page.</p>}
        </section>
        <div className="space-y-6 xl:col-span-2">
          <section className="card p-4">
            <h2 className="section mb-3">Money in and out<InfoTip label="Money in and out" text="Left: this order's sales the way Shopify's sales report counts them. Right: what it cost (product cost from Inventory Hub on the order date, the shipping label, the payment fee) and what was left." /></h2>
            <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
              <div>
                <div className="mb-1 text-sm font-medium">Sales report view <span className="muted text-xs font-normal">the same lines Shopify&apos;s sales reports count for this order</span></div>
                {stale && <p className="mb-1 text-xs text-[var(--bad-text)]">These stored figures do not match Shopify&apos;s payments yet ({usd(N(o.totalSales))} against {usd(netPay)}). This order is waiting for its re-read from Shopify, which corrects them.</p>}
                <Ledger rows={[
                  { label: "Items at full price", value: N(o.grossSales), kind: "plain" },
                  { label: "Discounts", value: N(o.discounts), kind: "minus", hint: o.discountCodes.length ? o.discountCodes.join(", ") : undefined },
                  N(o.returns) < 0
                    ? { label: "Refund not paid out yet", value: N(o.returns), kind: "minus", hint: "Shopify adds this back until the money goes out" }
                    : { label: "Returns", value: N(o.returns), kind: "minus" },
                  { label: "Net sales", value: N(o.netSales), kind: "total" },
                  { label: "Shipping charged", value: N(o.shippingCharged), kind: "plain" },
                  { label: "Taxes", value: N(o.taxes), kind: "plain", hint: "passed on, not income" },
                  { label: "Total sales", value: N(o.totalSales), kind: "total" },
                ]} />
              </div>
              <div>
                <div className="mb-1 text-sm font-medium">What it cost you</div>
                <Ledger rows={[
                  { label: "Net sales plus shipping charged", value: income, kind: "plain" },
                  { label: "Product cost", value: costed ? N(o.cogs) : null, kind: "minus", hint: "Inventory Hub cost on the order date", missing: "not costed yet" },
                  { label: "Shipping label", value: o.shippingCost == null ? null : N(o.shippingCost), kind: "minus", hint: o.shippingSource ? SHIP_SOURCE[o.shippingSource] ?? "label price, through Inventory Hub" : undefined, missing: shipPending ? (shipped ? "no price yet" : "not shipped yet") : "no label price for this channel" },
                  { label: "Payment fee", value: o.paymentFees == null ? null : N(o.paymentFees), kind: "minus", hint: (o.channelFeesSource === "faire" ? "Faire's payment processing fee" : words(o.gateway)) ?? undefined, missing: "unknown" },
                  ...(o.channelFees != null || !["online_store", "shop", "facebook_and_instagram", "meta_ai_and_muse", "draft_orders"].includes(o.channelKey)
                    ? [{ label: "Marketplace fee", value: o.channelFees == null ? null : N(o.channelFees), kind: "minus" as const, hint: o.channelFeesSource === "faire" ? "Faire's commission, from the order" : o.channelFeesSource === "rule" ? "marketplace fee rule on the Costs page" : undefined, missing: "no fee rule yet" }]
                    : []),
                  { label: "Order profit (before ads)", value: profit, kind: "total" },
                ]} />
                <p className="muted mt-2 text-xs">Ad spend and fixed costs are not tied to single orders, so they are not taken off here. They are on the Home page.</p>
              </div>
            </div>
          </section>

          <section className="card overflow-x-auto p-4">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section">Where this order came from<InfoTip label="Where this order came from" text="How the model picked at the top shares this order between the channels, campaigns and ads clicked before it. Sales credited = the order's net sales × its share." /></h2>
              <span className="flex items-center gap-2"><span className="muted text-xs">{f.window}-day window</span><ModelPick value={f.model} /></span>
            </div>
            {credits.length ? (
              <DataTable>
                <thead><tr><th>Channel</th><th>Campaign</th><th>Ad</th><th>Share of credit</th><th className="num">Sales credited</th></tr></thead>
                <tbody>
                  {credits.map((c, i) => (
                    <tr key={i}>
                      <td><ChannelLink channel={c.channel} /></td>
                      <td>{c.campaign ? (c.campaign.id ? <Link className="rec-link" href={`${adHref(c.campaign.id)}${qs(f, {})}`}>{c.campaign.name}</Link> : c.campaign.name) : "–"}</td>
                      <td>{c.ad ? <Link className="rec-link" href={`${adHref(c.ad.id)}${qs(f, {})}`}>{c.ad.name}</Link> : "–"}</td>
                      <td><ShareBar v={c.weight} /></td>
                      <td className="num">{usd(c.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : <p className="muted text-sm">{o.cancelledAt || o.test ? "Cancelled and test orders are not given credit." : "No credit worked out for this order yet. New orders are credited within a few minutes; orders older than the tracking history keep Shopify's own source below."}</p>}
            <div className="mt-3 grid gap-x-10 md:grid-cols-2">
              <Facts rows={[
                ["Customer said (survey)", survey ? `${survey.answer}${survey.other ? `: ${survey.other}` : ""}` : null],
                ["Shopify's own source", shopify ? `${channelLabel(shopify.channel)}${shopify.campaign ? `, ${shopify.campaign}` : ""}` : null],
                ["Discount codes", o.discountCodes.length ? o.discountCodes.map((c) => <Link key={c} className="rec-link ml-2" href={`/search?q=${encodeURIComponent(c)}&in=order`}>{c}</Link>) : null],
              ]} />
              <Facts rows={[
                ["First page Shopify saw", o.landingSite ? <span className="rec-id block"><UrlText url={o.landingSite} /></span> : null],
                ["Came from site", o.referringSite ? <span className="rec-id block"><UrlText url={o.referringSite} full /></span> : null],
              ]} />
            </div>
          </section>

          <section className="card overflow-x-auto p-4">
            <h2 className="section mb-2">What they searched on Google<InfoTip label="What they searched on Google" text="Every visit from Google in the 90 days before this order. Paid = they clicked one of your Google ads; organic = a free Google result. Google does not name the search for each person, so it is matched by time, page, device and ad. One search that fits is shown as it is; when several fit they are listed as likely, most likely first. Ad searches arrive within hours, organic ones up to 2 days later, and Google keeps rare searches private." /></h2>
            {googled.length ? (
              <DataTable>
                <thead><tr><th>Searched</th><th>Type</th><th>Campaign</th><th>Visit</th></tr></thead>
                <tbody>
                  {googled.map(({ s, kind }) => {
                    const terms = s.searchTerms ?? [];
                    return (
                      <tr key={s.id}>
                        <td className="min-w-[14rem]">
                          {terms.length ? <>
                            {terms.slice(0, 5).map((t) => <span key={t.q} className="block">&ldquo;{t.q}&rdquo;</span>)}
                            {!s.searchExact && <span className="muted block text-xs">{terms.length > 1 ? "likely one of these" : "likely"}{terms.length > 5 ? `, ${terms.length - 5} more fit` : ""}</span>}
                          </> : <span className="muted">{Date.now() - s.startedAt.getTime() < 3 * 86_400_000 ? "Not in from Google yet" : "Google kept it private"}</span>}
                          {s.searchKeyword && <span className="muted block text-xs">ad keyword &ldquo;{s.searchKeyword}&rdquo;</span>}
                        </td>
                        <td>{kind === "paid" ? "Paid" : "Organic"}</td>
                        <td>{s.campaignName ? (s.campaignKey ? <Link className="rec-link" href={`${adHref(s.campaignKey)}${qs(f, {})}`}>{s.campaignName}</Link> : s.campaignName) : <span className="muted">–</span>}</td>
                        <td className="whitespace-nowrap"><Link className="rec-link" href={`/site/sessions/${s.id}${qs(f, {})}`}>{clock(s.startedAt)}</Link>{s.id === d.buyVisitId && <span className="muted block text-xs">placed this order</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            ) : <p className="muted text-sm">{journey.sessions.length ? "None of the visits before this order came from a Google search." : "No website visit is linked to this order, so there is no search to show."}</p>}
          </section>

          <section className="card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
              <h2 className="section">Visits before this order{journey.sessions.length ? ` (${journey.sessions.length}, last 90 days)` : ""}</h2>
              {journey.sessions.length > 0 && <StripLegend />}
            </div>
            {journey.sessions.map((s) => (
              <div key={s.id} className={s.id === d.buyVisitId ? "border-l-2 border-[var(--st-good)]" : undefined}>
                <SessionRow s={s} strip={journey.strips.get(s.id) ?? []} href={`/site/sessions/${s.id}${qs(f, {})}`} showVisitor={d.shopper.visitorIds.length > 1} />
              </div>
            ))}
            {!journey.sessions.length && (
              <div className="muted p-4 text-sm">
                {o.visitorId ? "The visitor is known but no visits are on record in the 90 days before the order." : `No website visit is linked to this order. That is normal for orders that did not go through your own storefront (${o.channelName}), and for orders placed before the pixel was installed.`}
              </div>
            )}
          </section>
        </div>

        <div className="space-y-6">
          <section className="card p-4">
            <h2 className="section mb-2">Customer</h2>
            {customer ? (
              <>
                <Facts rows={[
                  ["Customer", <Link key="c" className="rec-link" href={customerHref(customer.id)}>{name || customer.email || customer.id}</Link>],
                  ["Email", o.email ?? customer.email],
                  ["Phone", customer.phone],
                  ["This order", `${ordinal(o.customerOrderIndex)} of ${Math.max(customer.ordersCount, o.customerOrderIndex)}`],
                  ["Lifetime net sales", usd(customer.totalSpent)],
                  ["First order", customer.firstOrderAt ? dateShort(customer.firstOrderAt) : null],
                  ["Ships to", [o.province, o.country].filter(Boolean).join(", ") || null],
                ]} />
                {siblings.length > 0 && (
                  <div className="mt-3">
                    <div className="muted mb-1 text-xs">Other orders by this customer</div>
                    {siblings.map((s) => (
                      <Link key={s.id} href={orderHref(s.id)} className="flex justify-between gap-3 border-b border-[var(--grid)] py-1.5 text-sm last:border-0 hover:underline">
                        <span><span className="rec-link">{s.name}</span><span className="muted ml-2 text-xs">{dateShort(s.processedAt)}</span></span><span className="tabular-nums">{usd(s.netSales)}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </>
            ) : <p className="muted text-sm">No customer account on this order (guest checkout or a marketplace order).{o.email ? ` Email: ${o.email}` : ""}</p>}
            <p className="muted mt-3 text-xs">Name, email and phone come from Shopify and show only to signed-in browsers. Street addresses are not stored.</p>
          </section>

          <section className="card p-4">
            <h2 className="section mb-2">Shipping labels</h2>
            {labels.length ? labels.map((l) => (
              <div key={l.id} className="border-b border-[var(--grid)] py-2 text-sm last:border-0">
                <div className="flex justify-between gap-3"><span className="font-medium">{[l.carrier, l.service].filter(Boolean).join(" ") || "Label"}</span><span className="tabular-nums">{l.cost == null ? <span className="muted">no price</span> : usd(l.cost)}</span></div>
                <div className="muted flex justify-between gap-3 text-xs"><span className="rec-id">{l.tracking ?? "no tracking number"}</span><span>{l.shippedAt ? dateShort(l.shippedAt) : words(l.orderStatus)}</span></div>
              </div>
            )) : <p className="muted text-sm">{o.shippingCost != null ? "No label read from Veeqo for this order. The shipping cost above comes from " + (o.shippingSource === "rule" ? "your shipping rule." : "the label price recorded when FBM bought it (read through Inventory Hub).") : shipPending ? (shipped ? "Shipped, but the label price has not come in yet." : "Not shipped yet.") : "No label on record."}</p>}
            {labels.length > 1 && <div className="mt-2 flex justify-between text-sm font-medium"><span>{labels.length} labels</span><span className="tabular-nums">{usd(labelTotal)}</span></div>}
            {o.hubShippingCost != null && o.shippingCost != null && Math.abs(N(o.hubShippingCost) - N(o.shippingCost)) >= 0.01 && <p className="muted mt-2 text-xs">Inventory Hub reports {usd(o.hubShippingCost)} for this order. The Veeqo figure is the one used.</p>}
          </section>

          {o.refunds.length > 0 && (
            <section className="card p-4">
              <h2 className="section mb-2">Refunds</h2>
              {pending > 0 && <p className="muted mb-1 text-xs">{usd(pending)} is still pending in Shopify: the refund is recorded but the money has not gone back to the customer yet.</p>}
              {o.refunds.map((r) => <div key={r.id} className="flex justify-between border-b border-[var(--grid)] py-1.5 text-sm last:border-0"><span>{dateShort(r.createdAt)}{r.restocked ? <span className="muted ml-2 text-xs">restocked</span> : null}</span><span className="tabular-nums">{N(r.amount) > 0 ? usd(r.amount) : <span className="muted">$0.00 paid back</span>}</span></div>)}
            </section>
          )}

          <section className="card p-4">
            <h2 className="section mb-2">How this record is linked</h2>
            <Facts rows={[
              ["Order number", <span key="n" className="rec-id">{o.name}</span>],
              ["Shopify order id", <span key="i" className="rec-id">{o.id}</span>],
              ["Shopify customer id", o.customerId ? <Link className="rec-link rec-id" href={customerHref(o.customerId)}>{o.customerId}</Link> : "none"],
              ["Visitor (pixel)", o.visitorId ? <Link className="rec-link" href={`/site/visitors/${o.visitorId}`}>{visitorName(o.visitorId)}</Link> : "not seen by the pixel"],
              ["Browsers joined to this shopper", d.shopper.visitorIds.length > 1 ? String(d.shopper.visitorIds.length) : null],
              ["Checkout id", o.checkoutToken ? <span className="rec-id">{o.checkoutToken.slice(0, 16)}</span> : null],
              ["Sold through", o.sourceName && o.sourceName !== o.channelKey ? `${o.channelName} (${o.sourceName})` : o.channelName],
              ["Tags", o.tags.length ? o.tags.join(", ") : null],
              ["Last synced", clock(o.syncedAt)],
            ]} />
            <p className="muted mt-2 text-xs">Costs attach by SKU and order date, labels by order number, visits by the visitor id saved on the cart.</p>
          </section>
        </div>
      </div>
    </Shell>
  );
}
