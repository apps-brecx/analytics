import { Shell } from "@/components/Shell";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { prisma } from "@/lib/db";
import { fmt } from "@/lib/format";
import { FUNNEL } from "@/lib/events";
import { AutoRefresh } from "@/components/AutoRefresh";
import { InfoTip } from "@/components/ui/InfoTip";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

export default async function Live({ searchParams }: { searchParams: SP }) {
  const now = Date.now();
  const active = new Date(now - 5 * 60_000), hour = new Date(now - 3600_000);
  const [sessions, feed, orders] = await Promise.all([
    prisma.webSession.findMany({ where: { endedAt: { gte: active }, isBot: false }, orderBy: { endedAt: "desc" }, take: 500 }),
    prisma.event.findMany({ where: { ts: { gte: hour }, type: { in: ["session_start", "product_viewed", "add_to_cart", "checkout_started", "checkout_completed", "rage_click", "js_error", "search_submitted"] } }, orderBy: { ts: "desc" }, take: 60 }),
    prisma.order.findMany({ where: { processedAt: { gte: hour }, test: false }, orderBy: { processedAt: "desc" }, take: 20 }),
  ]);
  const sessOf = new Map((await prisma.webSession.findMany({ where: { id: { in: [...new Set(feed.map((e) => e.sessionId))] } }, select: { id: true, channel: true, device: true, campaign: true } })).map((s) => [s.id, s]));
  const byStep = FUNNEL.map((f) => ({ ...f, n: sessions.filter((s) => s.maxStep >= f.step).length }));
  const byChannel = Object.entries(sessions.reduce<Record<string, number>>((a, s) => { a[s.channel] = (a[s.channel] ?? 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]);
  const LABEL: Record<string, string> = { session_start: "arrived", product_viewed: "viewed a product", add_to_cart: "added to cart", checkout_started: "started checkout", checkout_completed: "PURCHASED", rage_click: "rage-clicked", js_error: "hit a page error", search_submitted: "searched" };

  return (
    <Shell path="/live" sp={searchParams}>
      <AutoRefresh seconds={15} />
      <div className="flex items-baseline justify-between"><h1 className="page">Live now</h1><span className="muted text-xs">Refreshes every 15 seconds</span></div>
      <div className="kpis grid-cols-2 md:grid-cols-4">
        <div className="card has-corner p-4"><div className="muted label-row text-xs"><span className="lbl">On site now (last 5 min)</span><InfoTip corner term="liveNow" /></div><div className="text-3xl font-semibold">{sessions.length}</div></div>
        <div className="card has-corner p-4"><div className="muted label-row text-xs"><span className="lbl">With items in cart</span><InfoTip corner term="liveCart" /></div><div className="text-3xl font-semibold">{sessions.filter((s) => s.maxStep >= 4 && !s.orderId).length}</div></div>
        <div className="card has-corner p-4"><div className="muted label-row text-xs"><span className="lbl">In checkout</span><InfoTip corner term="liveCheckout" /></div><div className="text-3xl font-semibold">{sessions.filter((s) => s.maxStep >= 6 && !s.orderId).length}</div></div>
        <div className="card has-corner p-4"><div className="muted label-row text-xs"><span className="lbl">Orders in the last hour</span><InfoTip corner term="liveOrders" /></div><div className="text-3xl font-semibold">{orders.length}</div><div className="muted text-xs">{fmt(orders.reduce((a, o) => a + Number(o.totalSales), 0), "money")}</div></div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <section className="card p-4 md:col-span-2">
          <h2 className="section mb-2">Activity, last hour</h2>
          <ul className="space-y-1 text-sm">
            {feed.map((e) => { const s = sessOf.get(e.sessionId); return (
              <li key={String(e.id)} className="flex gap-3"><span className="muted w-16 shrink-0 tabular-nums">{e.ts.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })}</span>
                <span>A {s?.device ?? ""} visitor from <b><ChannelLink channel={s?.channel ?? "direct"} /></b>{s?.campaign ? ` (${s.campaign})` : ""} {LABEL[e.type] ?? e.type}{e.path ? <span className="muted"> on {e.path}</span> : null}</span></li>
            ); })}
            {!feed.length && <li className="muted">No activity in the last hour.</li>}
          </ul>
        </section>
        <div className="space-y-4">
          <section className="card p-4"><h2 className="section mb-2">Where people are now<InfoTip label="Where people are now" text="Visits active in the last 5 minutes, by the furthest step each one has reached." /></h2>
            <table className="data"><tbody>{byStep.map((s) => <tr key={s.key}><td>{s.label}</td><td className="num">{s.n}</td></tr>)}</tbody></table></section>
          <section className="card p-4"><h2 className="section mb-2">Traffic source now<InfoTip label="Traffic source now" text="Visits active in the last 5 minutes, by the channel that brought them." /></h2>
            <table className="data"><tbody>{byChannel.map(([c, n]) => <tr key={c}><td><ChannelLink channel={c} /></td><td className="num">{n}</td></tr>)}</tbody></table></section>
        </div>
      </div>
    </Shell>
  );
}
