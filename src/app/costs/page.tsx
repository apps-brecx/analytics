import { PageHead } from "@/components/ui/PageHead";
import { DataTable } from "@/components/ui/DataTable";
import { ownerState } from "@/lib/connect/owner";
import { ViewOnly } from "@/components/shell/ViewOnly";
import { Shell } from "@/components/Shell";
import Link from "next/link";
import { productHref } from "@/lib/search";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { prisma } from "@/lib/db";
import { getFilters } from "@/lib/filters";
import { COUNTED_EXPENSES } from "@/lib/metrics";
import { utcBounds } from "@/lib/tz";
import { fmt } from "@/lib/format";
import { isShopifySpend } from "@/lib/integrations/shopify-spend";
import { addExpense, addManualSpend, deleteExpense, deleteManualSpend, setManualCost } from "@/app/actions/costs";
import { MARKETING_CHANNELS } from "@/lib/channels";
import { Prisma } from "@prisma/client";
import { DateField } from "@/components/ui/DatePickers";
import { Select } from "@/components/ui/Select";
import { DIRECT, shippingCheck } from "@/lib/integrations/veeqo";
import { veeqoKey } from "@/lib/connect/creds";
import { invoiceMonths, STORE_CHANNELS } from "@/lib/integrations/fbmInvoices";
import { InfoTip } from "@/components/ui/InfoTip";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

/** A cost's day, stored without a time: "Oct 1, 2026". */
const dateOnly = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

const CATEGORIES = ["payroll", "rent", "shipping", "packaging", "marketing", "other"];
const KIND_LABEL: Record<string, string> = {
  fixed_monthly: "Fixed per month", one_time: "One-time", pct_revenue: "% of net sales", per_order: "Per order", per_item: "Per item",
  payment_pct: "Payment fee % (+ fixed)", shipping_per_order: "Shipping per order (when no label cost)",
  channel_pct: "Marketplace fee % of sales (+ fixed per order)",
};
const FEE_SOURCE = (v: string | null) => (v === "faire" ? "Faire, read from each order" : v === "rule" ? "Fee rule (below)" : "No fee known");

export default async function Costs({ searchParams }: { searchParams: SP }) {
  const [f, { canEdit }] = await Promise.all([getFilters(searchParams), ownerState()]);
  const b = utcBounds(f.range);
  const ch = f.channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(f.channels)})` : Prisma.sql`AND false`;
  const [ship, check, veeqoOn, veeqoSync, veeqoLoaded, adj, invMonths, invSync] = await Promise.all([
    prisma.$queryRaw<{ source: string | null; orders: number; cost: number; net: number }[]>`
      SELECT o."shippingSource" source, COUNT(*)::int orders, COALESCE(SUM(o."shippingCost"), 0)::float8 cost, COALESCE(SUM(o."netSales"), 0)::float8 net
        FROM "Order" o WHERE NOT o.test AND o."cancelledAt" IS NULL AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} ${ch} GROUP BY 1 ORDER BY 2 DESC`,
    shippingCheck(),
    veeqoKey().then(Boolean),
    prisma.syncStatus.findUnique({ where: { source: "veeqo" } }),
    prisma.setting.findUnique({ where: { key: "veeqo_history_loaded" } }),
    prisma.$queryRaw<{ orders: number; amount: number }[]>`
      SELECT COUNT(*)::int orders, COALESCE(SUM(a.amount), 0)::float8 amount
        FROM "ShippingAdjustment" a JOIN "Order" o ON o.id = a."orderId"
       WHERE NOT o.test AND o."cancelledAt" IS NULL AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} ${ch}`.then((r) => r[0]),
    invoiceMonths(),
    prisma.syncStatus.findUnique({ where: { source: "fbm-invoices" } }),
  ]);
  // Marketplace commission by sales channel and where each figure comes from.
  const mkt = await prisma.$queryRaw<{ channel: string; source: string | null; orders: number; sales: number; fees: number; pay: number }[]>`
    SELECT o."channelKey" channel, o."channelFeesSource" source, COUNT(*)::int orders,
           COALESCE(SUM(o."netSales" + o."shippingCharged"), 0)::float8 sales, COALESCE(SUM(o."channelFees"), 0)::float8 fees,
           COALESCE(SUM(o."paymentFees"), 0)::float8 pay
      FROM "Order" o WHERE NOT o.test AND o."cancelledAt" IS NULL AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} ${ch}
       AND o."channelKey" NOT IN ('online_store', 'shop', 'facebook_and_instagram', 'meta_ai_and_muse', 'draft_orders', 'point_of_sale')
     GROUP BY 1, 2 ORDER BY 4 DESC`;
  const shipOrders = ship.reduce((a, r) => a + r.orders, 0), shipCost = ship.reduce((a, r) => a + r.cost, 0), shipNet = ship.reduce((a, r) => a + r.net, 0);
  const SHIP_SOURCE = (v: string | null) => (v === DIRECT ? "Veeqo (read directly)" : v === "rule" ? "Shipping rule (estimate)" : v == null ? "No label cost" : v === "veeqo" ? "Veeqo label price (through Inventory Hub)" : `Inventory Hub (${v})`);
  const [skus, rules, spends, hub] = await Promise.all([
    prisma.$queryRaw<{ sku: string | null; title: string; units: number; revenue: unknown; cost: unknown; uncosted: number }[]>`
      SELECT l.sku, MIN(l.title) title, SUM(l.quantity)::int units, SUM(l.price * l.quantity - l.discount) revenue,
             SUM(l."unitCost" * COALESCE(l."costQuantity", l.quantity)) cost, COUNT(*) FILTER (WHERE l."unitCost" IS NULL AND l.price > 0)::int uncosted
        FROM "OrderLine" l JOIN "Order" o ON o.id = l."orderId"
       WHERE NOT o.test AND o."cancelledAt" IS NULL AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} ${ch}
       GROUP BY l.sku ORDER BY 4 DESC NULLS LAST LIMIT 300`,
    // Expenses that count, plus the payment, shipping and marketplace rules (software and platform fees are left out of costs).
    prisma.expenseRule.findMany({ where: { OR: [COUNTED_EXPENSES, { kind: { in: ["payment_pct", "shipping_per_order", "channel_pct"] } }] }, orderBy: { createdAt: "desc" } }),
    prisma.manualSpend.findMany({ orderBy: { date: "desc" }, take: 50 }),
    prisma.syncStatus.findUnique({ where: { source: "inventory-hub" } }),
  ]);
  const latest = await prisma.unitCost.findMany({ where: { sku: { in: skus.map((s) => (s.sku ?? "").toLowerCase()) } }, orderBy: { effectiveFrom: "desc" } });
  const costOf = new Map<string, (typeof latest)[number]>();
  for (const c of latest) { const prev = costOf.get(c.sku); if (!prev || (c.effectiveFrom.getTime() === prev.effectiveFrom.getTime() && c.source === "manual")) costOf.set(c.sku, c); }
  const missing = skus.filter((s) => s.uncosted > 0);

  return (
    <Shell path="/costs" sp={searchParams}>
      <PageHead title="Costs" />
      {!canEdit && <ViewOnly />}
      <p className="muted text-sm">Unit costs come from Inventory Hub every hour{hub?.ranAt ? ` (last pull ${hub.ranAt.toISOString().slice(0, 16).replace("T", " ")} UTC)` : " (not connected yet)"}. Change a cost in Inventory Hub so the P&amp;L and this dashboard stay the same; use an override here only for edge cases like free gifts.</p>

      {missing.length > 0 && (
        <section className="banner warn flex-col gap-1">
          <h2 className="section">{missing.length} SKU{missing.length > 1 ? "s" : ""} sold without a cost</h2>
          <p className="text-sm">Their profit is overstated until Inventory Hub (or an override below) has a cost: {missing.slice(0, 12).map((s) => s.sku ?? "(no SKU)").join(", ")}{missing.length > 12 ? "…" : ""}</p>
        </section>
      )}

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">COGS by SKU ({fmtRange(f.range)}, selected channels)</h2>
        <DataTable className="wide">
          <thead><tr><th>SKU</th><th>Product</th><th className="num">Units</th><th className="num">Sales</th><th className="num">Unit cost now</th><th>Source</th><th className="num">COGS</th><th className="num">Margin</th><th data-nosort="">Override</th></tr></thead>
          <tbody>
            {skus.map((s) => {
              const c = costOf.get((s.sku ?? "").toLowerCase());
              const rev = Number(s.revenue ?? 0), cogs = Number(s.cost ?? 0);
              return (
                <tr key={s.sku ?? s.title}>
                  <td className="font-mono text-xs">{s.sku ?? "–"}</td>
                  <td className="max-w-[205px] truncate" title={s.title}>{s.sku ? <Link className="rec-link" href={productHref({ sku: s.sku })}>{s.title}</Link> : s.title}</td>
                  <td className="num">{s.units}</td>
                  <td className="num">{fmt(rev, "money")}</td>
                  <td className="num">{c ? fmt(Number(c.cost), "money") : <span className="text-[var(--bad-text)]">missing</span>}</td>
                  <td className="muted whitespace-nowrap text-xs">{c ? <>{c.source === "manual" ? "Override" : "Inventory Hub"}<br />from {dateOnly(c.effectiveFrom)}</> : ""}</td>
                  <td className="num">{fmt(cogs, "money")}</td>
                  <td className="num">{rev && cogs ? fmt(1 - cogs / rev, "pct") : "–"}</td>
                  <td>
                    {canEdit && s.sku && (
                      <form action={setManualCost} className="flex gap-1">
                        <input type="hidden" name="sku" value={s.sku} />
                        <input name="cost" type="number" step="0.0001" min="0" placeholder="$" className="input w-16" aria-label={`Override cost for ${s.sku}`} />
                        <DateField name="from" today={f.today} className="w-32" ariaLabel={`Effective from, for ${s.sku}`} placeholder="From today" />
                        <button className="btn">Save</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </section>

      <section id="shipping" className="card scroll-mt-20 space-y-3 overflow-x-auto p-4">
        <div>
          <h2 className="section">Shipping label cost ({fmtRange(f.range)}, selected channels)</h2>
          <p className="muted text-xs">
            {veeqoOn
              ? <>The price paid for each label is read from Veeqo itself{veeqoSync?.ranAt ? ` (last read ${veeqoSync.ranAt.toISOString().slice(0, 16).replace("T", " ")} UTC)` : ""}. {veeqoLoaded ? "" : `Veeqo's 24-month history is still loading${veeqoSync?.message ? ` (${veeqoSync.message.replace("Loading history: ", "")})` : ""}; until it finishes, older orders show Inventory Hub's figure. `}</>
              : <>Labels are bought through Veeqo. Inventory Hub reads the price of each one from Veeqo every hour, and the dashboard reads it from Inventory Hub every few minutes. </>}
            What the carriers billed above or below those label prices (re-weighs, address corrections, surcharges, credits) is added from the carrier invoices saved in FBM; see the table by month below.
          </p>
        </div>
        <DataTable>
          <thead><tr><th>Where the cost comes from</th><th className="num">Orders</th><th className="num">Label cost</th><th className="num">Per order</th><th className="num">% of net sales</th></tr></thead>
          <tbody>
            {ship.map((r) => (
              <tr key={r.source ?? "none"}><td>{SHIP_SOURCE(r.source)}</td><td className="num">{r.orders.toLocaleString()}</td><td className="num">{r.source == null ? "–" : fmt(r.cost, "money")}</td>
                <td className="num">{r.source == null || !r.orders ? "–" : fmt(r.cost / r.orders, "money")}</td><td className="num">{r.source == null || !r.net ? "–" : fmt(r.cost / r.net, "pct")}</td></tr>
            ))}
            <tr className="font-medium"><td>Label prices, all orders</td><td className="num">{shipOrders.toLocaleString()}</td><td className="num">{fmt(shipCost, "money")}</td><td className="num">{shipOrders ? fmt(shipCost / shipOrders, "money") : "–"}</td><td className="num">{shipNet ? fmt(shipCost / shipNet, "pct") : "–"}</td></tr>
            <tr><td>Carrier invoices vs label prices (FBM)</td><td className="num">{adj.orders.toLocaleString()}</td><td className="num">{adj.orders ? fmt(adj.amount, "money") : "–"}</td><td className="num">–</td><td className="num">{shipNet && adj.orders ? fmt(adj.amount / shipNet, "pct") : "–"}</td></tr>
            <tr className="font-medium"><td>Shipping cost used in profit</td><td className="num">{shipOrders.toLocaleString()}</td><td className="num">{fmt(shipCost + adj.amount, "money")}</td><td className="num">{shipOrders ? fmt((shipCost + adj.amount) / shipOrders, "money") : "–"}</td><td className="num">{shipNet ? fmt((shipCost + adj.amount) / shipNet, "pct") : "–"}</td></tr>
          </tbody>
        </DataTable>

        <div className="space-y-2">
          <h3 className="text-sm font-medium">Carrier invoices against label prices, by month</h3>
          <p className="muted text-xs">
            UPS, Amazon Shipping and USPS (Veeqo) invoices saved on FBM&apos;s Shipping report, read through Inventory Hub every hour{invSync?.ranAt ? ` (last read ${invSync.ranAt.toISOString().slice(0, 16).replace("T", " ")} UTC)` : " (not read yet)"}.
            FBM matches each billed line to a label by tracking number. Counted here: labels for this store&apos;s orders (FBM channels {STORE_CHANNELS.join(", ")}). Each month&apos;s difference, less this store&apos;s share of credits, is spread over that month&apos;s labelled orders by label cost.
            Invoices saved in FBM before it kept per-label breakdowns have no label side and count nothing. Billed lines FBM could not match to any label are shown but not counted.
          </p>
          {invMonths.length === 0 ? <p className="muted text-xs">No invoices read yet.</p> : (
            <DataTable>
              <thead><tr><th>Month</th><th className="num">Invoices</th><th className="num">Labels billed</th><th className="num">Billed</th><th className="num">Label prices</th><th className="num">Credits share</th><th className="num">Difference added</th><th className="num">Unmatched lines</th><th className="num">Other channels billed</th></tr></thead>
              <tbody>{invMonths.map((m) => (
                <tr key={m.month}><td>{m.month}</td><td className="num">{m.invoices}{m.partialInvoices ? ` (${m.partialInvoices} without breakdown)` : ""}</td>
                  <td className="num">{m.labels.toLocaleString()}{m.recordedLabels !== m.labels ? ` (${m.recordedLabels.toLocaleString()} priced)` : ""}</td>
                  <td className="num">{fmt(m.billed, "money")}</td><td className="num">{fmt(m.recorded, "money")}</td><td className="num">{m.refundShare ? fmt(-m.refundShare, "money") : "–"}</td>
                  <td className="num font-medium">{fmt(m.adjustment, "money")}{m.recorded ? ` (${m.adjustment >= 0 ? "+" : ""}${((m.adjustment / m.recorded) * 100).toFixed(1)}%)` : ""}</td>
                  <td className="num">{m.unmatched ? fmt(m.unmatched, "money") : "–"}</td><td className="num">{fmt(m.otherChannelsBilled, "money")}</td></tr>
              ))}</tbody>
            </DataTable>
          )}
        </div>

        {check.labels > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Cross-check: Veeqo against Inventory Hub (all time)</h3>
            <div className="kpis grid-cols-2 md:grid-cols-4">
              <div className="card has-corner px-3.5 py-2.5"><div className="muted label-row text-xs"><span className="lbl">Orders both report</span><InfoTip corner term="veeqoBoth" /></div><div className="kpi-v">{check.both.toLocaleString()}</div><div className="muted text-xs">{check.same.toLocaleString()} agree to the cent, {check.differ.toLocaleString()} differ</div></div>
              <div className="card has-corner px-3.5 py-2.5"><div className="muted label-row text-xs"><span className="lbl">Total on those orders</span><InfoTip corner term="veeqoTotal" /></div><div className="kpi-v">{fmt(check.veeqoTotal, "money")}</div><div className="muted text-xs">Inventory Hub says {fmt(check.hubTotal, "money")} ({check.hubTotal ? `${check.veeqoTotal >= check.hubTotal ? "+" : ""}${(((check.veeqoTotal - check.hubTotal) / check.hubTotal) * 100).toFixed(2)}%` : "–"})</div></div>
              <div className="card has-corner px-3.5 py-2.5"><div className="muted label-row text-xs"><span className="lbl">Only Veeqo has a cost</span><InfoTip corner term="onlyVeeqo" /></div><div className="kpi-v">{check.onlyVeeqo.toLocaleString()}</div><div className="muted text-xs">{fmt(check.onlyVeeqoTotal, "money")} of labels the hub did not report</div></div>
              <div className="card has-corner px-3.5 py-2.5"><div className="muted label-row text-xs"><span className="lbl">Only Inventory Hub has a cost</span><InfoTip corner term="onlyHub" /></div><div className="kpi-v">{check.onlyHub.toLocaleString()}</div><div className="muted text-xs">{fmt(check.onlyHubTotal, "money")}{veeqoLoaded ? "" : " (shrinks as the history loads)"}</div></div>
            </div>
            <p className="muted text-xs">
              {check.labels.toLocaleString()} labels read from Veeqo{check.first && check.last ? ` (${dateOnly(check.first)} to ${dateOnly(check.last)})` : ""}; {check.matchedLabels.toLocaleString()} belong to a Shopify order here.
              {check.unpriced > 0 && <> Labels with no price in Veeqo (bought outside Veeqo&apos;s rates): {check.unpriced.toLocaleString()}.</>}
              {check.otherCurrency > 0 && <> Labels priced in another currency and left out: {check.otherCurrency.toLocaleString()}.</>}
            </p>
            {check.biggest.length > 0 && (
              <details>
                <summary className="muted cursor-pointer text-xs">Largest differences</summary>
                <DataTable className="mt-1"><thead><tr><th>Order</th><th>Date</th><th className="num">Veeqo</th><th className="num">Inventory Hub</th><th className="num">Difference</th></tr></thead>
                  <tbody>{check.biggest.map((x) => <tr key={x.name}><td>{x.name}</td><td>{x.day}</td><td className="num">{fmt(x.veeqo, "money")}</td><td className="num">{fmt(x.hub, "money")}</td><td className="num">{fmt(x.veeqo - x.hub, "money")}</td></tr>)}</tbody></DataTable>
              </details>
            )}
            {check.unmatched.length > 0 && (
              <details>
                <summary className="muted cursor-pointer text-xs">Veeqo labels that are not on a Shopify order here (other sales channels)</summary>
                <DataTable className="mt-1"><thead><tr><th>Veeqo channel</th><th className="num">Labels</th><th className="num">Cost</th></tr></thead>
                  <tbody>{check.unmatched.map((x) => <tr key={x.channel}><td>{x.channel}</td><td className="num">{x.labels.toLocaleString()}</td><td className="num">{fmt(x.cost, "money")}</td></tr>)}</tbody></DataTable>
              </details>
            )}
          </div>
        )}
      </section>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Marketplace fees</h2>
        <p className="muted mb-2 text-xs">What each marketplace keeps from a sale. Faire writes its commission and payment fee on every order, so those are exact. For the others, add a &quot;Marketplace fee %&quot; rule below with the channel key.</p>
        <DataTable>
          <thead><tr><th>Sales channel</th><th>Where the fee comes from</th><th className="num">Orders</th><th className="num">Sales + shipping</th><th className="num">Commission</th><th className="num">Payment fees</th><th className="num">% of sales</th></tr></thead>
          <tbody>
            {mkt.map((r) => (
              <tr key={`${r.channel}-${r.source}`}>
                <td>{r.channel}</td><td className={r.source ? "" : "muted"}>{FEE_SOURCE(r.source)}</td>
                <td className="num">{r.orders.toLocaleString()}</td><td className="num">{fmt(r.sales, "money")}</td>
                <td className="num">{r.source ? fmt(r.fees, "money") : "–"}</td><td className="num">{r.pay ? fmt(r.pay, "money") : "–"}</td>
                <td className="num">{r.sales && (r.fees || r.pay) ? `${(((r.fees + r.pay) / r.sales) * 100).toFixed(1)}%` : "–"}</td>
              </tr>
            ))}
            {!mkt.length && <tr><td colSpan={7} className="muted">No marketplace orders in this range.</td></tr>}
          </tbody>
        </DataTable>
      </section>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Expenses and cost rules</h2>
        <DataTable className="mb-3">
          <thead><tr><th>Name</th><th>Type</th><th>Category</th><th className="num">Amount</th><th>Channels</th><th>From</th><th>To</th><th></th></tr></thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td><td>{KIND_LABEL[r.kind] ?? r.kind}{r.gateway ? ` (${r.gateway})` : ""}</td><td>{r.category}</td>
                <td className="num">{r.kind.endsWith("pct") || r.kind === "pct_revenue" ? `${Number(r.amount)}%${Number(r.fixedAdd) ? ` + ${fmt(Number(r.fixedAdd), "money")}` : ""}` : fmt(Number(r.amount), "money")}</td>
                <td className="text-xs">{r.channelKeys.length ? r.channelKeys.join(", ") : "All"}</td>
                <td>{dateOnly(r.startDate)}</td><td>{r.endDate ? dateOnly(r.endDate) : "–"}</td>
                <td>{canEdit && <form action={deleteExpense}><input type="hidden" name="id" value={r.id} /><button className="link text-xs">Delete</button></form>}</td>
              </tr>
            ))}
            {!rules.length && <tr><td colSpan={8} className="muted">No expenses yet.</td></tr>}
          </tbody>
        </DataTable>
        {canEdit && (
          <form action={addExpense} className="flex flex-wrap items-end gap-2 text-sm">
            <label className="field"><span>Name</span><input name="name" required placeholder="e.g. Payroll" className="input" /></label>
            <label className="field"><span>Type</span><Select name="kind" ariaLabel="Type of cost" wide options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))} /></label>
            <label className="field"><span>Category</span><Select name="category" ariaLabel="Category" options={CATEGORIES.map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) }))} /></label>
            <label className="field"><span>Amount</span><input name="amount" required type="number" step="0.0001" placeholder="$ or %" className="input w-32" /></label>
            <label className="field"><span>Fixed $ (optional)</span><input name="fixedAdd" type="number" step="0.01" placeholder="$" className="input w-32" /></label>
            <label className="field"><span>Gateway (optional)</span><input name="gateway" placeholder="e.g. paypal" className="input w-44" /></label>
            <label className="field"><span>Channels (optional)</span><input name="channels" placeholder="All channels" className="input w-48" /></label>
            <label className="field"><span>Starts</span><DateField name="startDate" today={f.today} ariaLabel="Starts on" placeholder="Starts today" /></label>
            <label className="field"><span>Ends (optional)</span><DateField name="endDate" today={f.today} ariaLabel="Ends on" placeholder="No end date" /></label>
            <button className="btn btn-primary">Add</button>
          </form>
        )}
      </section>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-1">Other marketing spend</h2>
        <p className="muted mb-2 text-xs">Shop Campaigns and Shopify Email costs come from Shopify by themselves every hour. Anything else, like an influencer fee, can be added below.</p>
        <DataTable className="mb-3">
          <thead><tr><th>Date</th><th>Channel</th><th>What</th><th className="num">Amount</th><th></th></tr></thead>
          <tbody>
            {spends.map((s) => (
              <tr key={s.id}><td>{dateOnly(s.date)}</td><td><ChannelLink channel={s.channel} /></td><td>{s.label}</td><td className="num">{fmt(Number(s.amount), "money")}</td>
                <td>{canEdit && !isShopifySpend(s) && <form action={deleteManualSpend}><input type="hidden" name="id" value={s.id} /><button className="link text-xs">Delete</button></form>}</td></tr>
            ))}
            {!spends.length && <tr><td colSpan={5} className="muted">None yet.</td></tr>}
          </tbody>
        </DataTable>
        {canEdit && (
          <form action={addManualSpend} className="flex flex-wrap items-end gap-2 text-sm">
            <label className="field"><span>Date</span><DateField name="date" today={f.today} required ariaLabel="Date of the spend" /></label>
            <label className="field"><span>Channel</span><Select name="channel" ariaLabel="Channel" options={Object.entries(MARKETING_CHANNELS).filter(([k, v]) => !v.platform || k === "email" || k === "sms").map(([k, v]) => ({ value: k, label: v.label }))} /></label>
            <label className="field"><span>What it was for</span><input name="label" placeholder="e.g. @creator flat fee" className="input" /></label>
            <label className="field"><span>Amount</span><input name="amount" type="number" step="0.01" required placeholder="$" className="input w-28" /></label>
            <button className="btn btn-primary">Add</button>
          </form>
        )}
      </section>
    </Shell>
  );
}
