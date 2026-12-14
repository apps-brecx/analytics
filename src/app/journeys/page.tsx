import Link from "next/link";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { BarChart } from "@/components/BarChart";
import { getFilters, qs } from "@/lib/filters";
import { orderPaths, summarizePaths, timeline, collapse } from "@/lib/journeys";
import { channelLabel } from "@/lib/channels";
import { FUNNEL } from "@/lib/events";
import { fmt } from "@/lib/format";
import { STORE_TZ } from "@/lib/tz";
import { InfoTip } from "@/components/ui/InfoTip";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const when = (d: Date | number) => new Date(d).toLocaleString("en-US", { timeZone: STORE_TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const STEP = Object.fromEntries(FUNNEL.map((f) => [f.step, f.label]));

function Path({ chs }: { chs: string[] }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {chs.map((c, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <span className="muted" aria-hidden>→</span>}
          <span className="rounded border border-[var(--border)] px-1.5 py-0.5 text-xs">{c === "…" ? "…" : channelLabel(c)}</span>
        </span>
      ))}
    </span>
  );
}

export default async function Journeys({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const orderId = one(searchParams.order), visitorId = one(searchParams.visitor);
  if (orderId || visitorId) return <Timeline sp={searchParams} orderId={orderId} visitorId={visitorId} back={`/journeys${qs(f)}`} />;

  const { paths, unseen } = await orderPaths(f.range, f.channels, f.window);
  const s = summarizePaths(paths);
  const firstChannels = [...s.firstLast.keys()];
  const lastChannels = [...new Set([...s.firstLast.values()].flatMap((m) => [...m.keys()]))];

  return (
    <Shell path="/journeys" sp={searchParams}>
      <div className="flex items-baseline justify-between">
        <h1 className="page">Customer journeys</h1>
        <span className="muted text-sm">Touchpoints in the {f.window} days before each order · {f.range.from} to {f.range.to}</span>
      </div>

      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Stat label="Orders with a journey" v={fmt(s.withTouches, "int")} hint={unseen ? `${fmt(unseen, "int")} orders the pixel did not see` : undefined} info="ordersWithJourney" />
        <Stat label="Touchpoints per order" v={s.avgTouches.toFixed(1)} info="touchpointsPerOrder" />
        <Stat label="Days from first touch" v={s.avgDays.toFixed(1)} info="daysFromFirstTouch" />
        <Stat label="Bought on first touch" v={fmt(s.singleTouchShare, "pct")} info="boughtOnFirstTouch" />
        <Stat label="Distinct paths" v={fmt(s.top.length, "int")} info="distinctPaths" />
      </section>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Most common paths to purchase<InfoTip term="paths" /></h2>
        <table className="data">
          <thead><tr><th>Path (repeats merged)</th><th className="num">Orders</th><th className="num">Share</th><th className="num">Revenue</th><th className="num">AOV</th><th className="num">New customers</th><th className="num">Avg days</th></tr></thead>
          <tbody>
            {s.top.slice(0, 25).map((t) => (
              <tr key={t.path.join(">")}>
                <td><Path chs={t.path} /></td>
                <td className="num">{fmt(t.orders, "int")}</td>
                <td className="num">{fmt(t.orders / (s.withTouches || 1), "pct")}</td>
                <td className="num">{fmt(t.revenue, "money")}</td>
                <td className="num">{fmt(t.revenue / t.orders, "money")}</td>
                <td className="num">{fmt(t.newCustomers / t.orders, "pct")}</td>
                <td className="num">{(t.days / t.orders).toFixed(1)}</td>
              </tr>
            ))}
            {!s.top.length && <tr><td colSpan={7} className="muted">No journeys yet. They appear once the pixel is installed and orders come in.</td></tr>}
          </tbody>
        </table>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-1">Who starts journeys and who closes them<InfoTip term="firstLast" /></h2>
          <p className="muted mb-2 text-xs">Rows: first touch. Columns: last touch before buying. Orders.</p>
          <table className="data">
            <thead><tr><th>First \ Last</th>{lastChannels.map((l) => <th key={l} className="num">{channelLabel(l)}</th>)}</tr></thead>
            <tbody>
              {firstChannels.map((fc) => {
                const row = s.firstLast.get(fc)!;
                const max = Math.max(...[...s.firstLast.values()].flatMap((m) => [...m.values()]));
                return (
                  <tr key={fc}>
                    <td><ChannelLink channel={fc} keep={qs(f)} /></td>
                    {lastChannels.map((l) => {
                      const v = row.get(l) ?? 0;
                      return <td key={l} className="num" style={{ background: v ? `color-mix(in srgb, var(--series-1) ${Math.round((v / max) * 45)}%, transparent)` : undefined }}>{v || ""}</td>;
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
        <section className="card p-4">
          <h2 className="section mb-2">Touchpoints before buying<InfoTip label="Touchpoints before buying" text="Orders with a journey, grouped by how many tracked visits came before the order (in the click window)." /></h2>
          <BarChart data={s.lengths} x="touches" y="orders" label="Orders" />
        </section>
      </div>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Recent orders: click one to see its full journey</h2>
        <table className="data">
          <thead><tr><th>Order</th><th>When</th><th className="num">Net sales</th><th>Customer</th><th>Journey</th></tr></thead>
          <tbody>
            {paths.slice(0, 40).map((p) => (
              <tr key={p.orderId}>
                <td><Link className="underline" href={`/journeys${qs(f, { order: p.orderId })}`}>{p.name}</Link></td>
                <td>{when(p.ts)}</td>
                <td className="num">{fmt(p.netSales, "money")}</td>
                <td>{p.isFirstOrder ? "New" : "Returning"}</td>
                <td>{p.channels.length ? <Path chs={collapse(p.channels)} /> : <span className="muted">No tracked visits</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Shell>
  );
}

async function Timeline({ sp, orderId, visitorId, back }: { sp: SP; orderId: string | null; visitorId: string | null; back: string }) {
  const t = await timeline({ orderId: orderId ?? undefined, visitorId: visitorId ?? undefined });
  const o = t.order;
  return (
    <Shell path="/journeys" sp={sp}>
      <Link href={back} className="text-sm underline">← All journeys</Link>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">{o ? `Order ${o.name}` : "Visitor journey"}</h1>
        {o && <span className="muted text-sm">{when(o.processedAt)} · {fmt(Number(o.netSales), "money")} net · {o.isFirstOrder ? "new customer" : `order #${o.customerOrderIndex} for this customer`} · {o.channelName}</span>}
      </div>

      {o && (
        <section className="grid gap-3 md:grid-cols-3">
          <div className="card p-3 text-sm">
            <div className="muted text-xs">Items</div>
            <ul className="mt-1 space-y-0.5">{o.lines.map((l) => <li key={l.id}>{l.quantity} × {l.title}</li>)}</ul>
          </div>
          <div className="card has-corner p-3 text-sm">
            <div className="muted label-row text-xs"><span className="lbl">House model credit (30 days)</span><InfoTip corner label="House model credit" text="How this order is shared between the channels clicked in the 30 days before it, by the House model. The shares add up to 100%." /></div>
            <ul className="mt-1 space-y-0.5">{o.credits.sort((a, b) => b.weight - a.weight).map((c) => <li key={c.id}><ChannelLink channel={c.channel} />: {fmt(c.weight, "pct")}</li>)}</ul>
            {!o.credits.length && <div className="muted">Not credited yet (runs nightly).</div>}
          </div>
          <div className="card p-3 text-sm">
            <div className="muted text-xs">Survey answer</div>
            <div className="mt-1">{t.survey?.answer ?? <span className="muted">No answer</span>}</div>
            {o.discountCodes.length > 0 && <><div className="muted mt-2 text-xs">Discount codes</div><div>{o.discountCodes.join(", ")}</div></>}
          </div>
        </section>
      )}

      <section className="card p-4">
        <h2 className="section mb-3">{t.sessions.length} {t.sessions.length === 1 ? "visit" : "visits"}{t.visitors.length > 1 ? ` across ${t.visitors.length} devices` : ""}</h2>
        {!t.sessions.length && <p className="muted text-sm">Our pixel did not see this {o ? "order's" : "visitor's"} visits{o?.landingSite ? `. Shopify recorded the landing page ${o.landingSite}` : ""}.</p>}
        <ol className="relative space-y-4 border-l border-[var(--border)] pl-5">
          {t.sessions.map((s) => (
            <li key={s.id}>
              <span className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ${s.orderId ? "bg-[var(--series-3)]" : "bg-[var(--series-1)]"}`} aria-hidden />
              <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
                <span className="font-medium">{when(s.startedAt)}</span>
                <span><ChannelLink channel={s.channel} />{s.campaign ? ` · ${s.campaign}` : ""}</span>
                <span className="muted text-xs">{s.device ?? ""} · {s.pageviews} pages · {fmt(s.engagedMs / 1000, "duration")} engaged · reached &quot;{STEP[s.maxStep] ?? "Visited"}&quot;</span>
                {s.orderId && <Link href={`/orders/${s.orderId}`} className="rounded bg-[var(--series-3)]/20 px-1.5 text-xs hover:underline">Purchased: open order</Link>}
              </div>
              {s.landingPage && <div className="muted truncate text-xs">Landed on {s.landingPage}</div>}
              {s.events.length > 0 && (
                <details className="mt-1 text-xs">
                  <summary className="muted cursor-pointer">{s.events.length} events</summary>
                  <ul className="mt-1 space-y-0.5 pl-2">
                    {s.events.map((e, i) => <li key={i}><span className="muted tabular-nums">{new Date(e.ts).toLocaleTimeString("en-US", { timeZone: STORE_TZ })}</span> {e.type.replace(/_/g, " ")} {e.path ?? ""}</li>)}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ol>
      </section>

      {t.orders.length > 1 && (
        <section className="card p-4 text-sm">
          <h2 className="section mb-2">All orders from this person</h2>
          <ul className="space-y-0.5">{t.orders.map((x) => <li key={x.id}><Link className="underline" href={`/journeys?order=${x.id}`}>{x.name}</Link> · {when(x.processedAt)} · {fmt(Number(x.netSales), "money")}</li>)}</ul>
        </section>
      )}
    </Shell>
  );
}
