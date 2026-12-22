import { PageTitle } from "@/components/PageTitle";
import { DataTable } from "@/components/ui/DataTable";
import { MoreRows } from "@/components/ui/MoreRows";
import Link from "next/link";
import { ChartCard } from "@/components/charts/ChartCard";
import { ServerColumns } from "@/components/charts/ServerColumns";
import { BackLink } from "@/components/back/BackLink";
import { SelectAll, SelectBox } from "@/components/lists/SelectBox";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { vs } from "@/components/Card";
import { getFilters, qs } from "@/lib/filters";
import { customerSummary, firstUrls, orderPaths, orderPeople, pathKey, summarizePaths, timeline, collapse, visitSources, type VisitSource } from "@/lib/journeys";
import type { ShopifyVisit, ShopifyVisits } from "@/lib/integrations/shopify";
import type { Visit } from "@/lib/marketing-links";
import { Tile } from "@/components/site/Bits";
import { Panel } from "@/components/Panel";
import { ownerState } from "@/lib/connect/owner";
import { channelHref } from "@/lib/marketing-links";
import { customerHref, orderHref, productHref } from "@/lib/search";
import { channelLabel, classifyLanding } from "@/lib/channels";
import { FUNNEL } from "@/lib/events";
import { fmt } from "@/lib/format";
import { STORE_TZ } from "@/lib/tz";
import { InfoTip } from "@/components/ui/InfoTip";
import { visitSearches } from "@/lib/site/visit-search";
import { searchShort } from "@/lib/site/search-match";
import { fmtRange } from "@/lib/days";
import { timeToConvert } from "@/lib/attribution-report";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const when = (d: Date | number) => new Date(d).toLocaleString("en-US", { timeZone: STORE_TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const STEP = Object.fromEntries(FUNNEL.map((f) => [f.step, f.label]));

const PER = 1000; // orders sent to the page at a time; MoreRows shows them 50 by 50, so the column filters see them all
const ordinal = (k: number) => `${k}${k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] ?? "th"}`;

/** A path as chips; each channel opens its channel page. */
function Path({ chs, keep = "" }: { chs: string[]; keep?: string }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {chs.map((c, i) => {
        const href = c === "…" ? null : channelHref(c, keep);
        const chip = "rounded border border-[var(--border)] px-1.5 py-0.5 text-xs";
        return (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <span className="muted" aria-hidden>→</span>}
            {href ? <Link href={href} className={`${chip} rec-link hover:border-[var(--accent)]`} title={`Open ${channelLabel(c)}`}>{channelLabel(c)}</Link> : <span className={chip}>{c === "…" ? "…" : channelLabel(c)}</span>}
          </span>
        );
      })}
    </span>
  );
}

export default async function Journeys({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const orderId = one(searchParams.order), visitorId = one(searchParams.visitor);
  if (orderId || visitorId) return <Timeline sp={searchParams} orderId={orderId} visitorId={visitorId} back={`/journeys${qs(f)}`} />;

  const [{ paths, unseen }, prev, { isOwner }, ttc] = await Promise.all([orderPaths(f.range, f.channels, f.window), f.compareRange ? orderPaths(f.compareRange, f.channels, f.window) : null, ownerState(), timeToConvert(f.range, f.channels)]);
  const s = summarizePaths(paths);
  const ps = prev ? summarizePaths(prev.paths) : null; // the same figures for the comparison dates
  const one1 = (n: number) => n.toFixed(1);
  const keep = qs(f);
  // What the order list below is narrowed to: one path, or a first + last channel pair.
  const selPath = one(searchParams.path), selFirst = one(searchParams.first), selLast = one(searchParams.last);
  const pg = Math.max(1, Number(one(searchParams.page)) || 1);
  const listed = paths.filter((p) => p.channels.length || !(selPath || selFirst))
    .filter((p) => (!selPath || pathKey(p.channels) === selPath) && (!selFirst || p.channels[0] === selFirst) && (!selLast || p.channels[p.channels.length - 1] === selLast));
  const shown = listed.slice((pg - 1) * PER, pg * PER);
  const people = isOwner ? await orderPeople(shown.map((p) => p.orderId)) : new Map();
  const here = (over: Record<string, string | null>) => `/journeys${qs(f, { path: selPath, first: selFirst, last: selLast, ...over })}`;
  const filtered = !!(selPath || selFirst || selLast);
  const firstChannels = [...s.firstLast.keys()];
  const lastChannels = [...new Set([...s.firstLast.values()].flatMap((m) => [...m.keys()]))];

  return (
    <Shell path="/journeys" sp={searchParams}>
      <div className="flex items-baseline justify-between">
        <PageTitle>Customer paths</PageTitle>
        <span className="muted text-sm">Touchpoints in the {f.window} days before each order · {fmtRange(f.range)}</span>
      </div>

      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Stat label="Orders with a journey" v={fmt(s.withTouches, "int")} hint={unseen ? `${fmt(unseen, "int")} orders the pixel did not see` : undefined} info="ordersWithJourney" vs={vs(s.withTouches, ps?.withTouches, "int")} />
        <Stat label="Touchpoints per order" v={s.avgTouches.toFixed(1)} info="touchpointsPerOrder" vs={vs(s.avgTouches, ps?.avgTouches, one1, { good: "neutral" })} />
        <Stat label="Days from first touch" v={s.avgDays.toFixed(1)} info="daysFromFirstTouch" vs={vs(s.avgDays, ps?.avgDays, one1, { good: "neutral" })} />
        <Stat label="Bought on first touch" v={fmt(s.singleTouchShare, "pct")} info="boughtOnFirstTouch" vs={vs(s.singleTouchShare, ps?.singleTouchShare, "pct", { good: "neutral" })} />
        <Stat label="Distinct paths" v={fmt(s.top.length, "int")} info="distinctPaths" vs={vs(s.top.length, ps?.top.length, "int", { good: "neutral" })} />
      </section>

      <section className="card overflow-x-auto p-4">
        <h2 className="section mb-2">Most common paths to purchase<InfoTip term="paths" /></h2>
        <MoreRows first={25}><DataTable>
          <thead><tr><th><InfoTip text="The channels someone came from before buying, in order, with repeats merged. Click a channel to open it, or the order count to see the orders." label="Path" />Path</th><th className="num">Orders</th><th className="num">Share</th><th className="num">Sales</th><th className="num">AOV</th><th className="num">New customers</th><th className="num">Avg days</th></tr></thead>
          <tbody>
            {s.top.slice(0, 500).map((t) => (
              <tr key={t.key} className={t.key === selPath ? "bg-[var(--surface-2)]" : undefined}>
                <td><Path chs={t.path} keep={keep} /></td>
                <td className="num"><Link className="rec-link" href={here({ path: t.key, first: null, last: null, page: null }) + "#orders"} title="See these orders">{fmt(t.orders, "int")}</Link></td>
                <td className="num">{fmt(t.orders / (s.withTouches || 1), "pct")}</td>
                <td className="num">{fmt(t.revenue, "money")}</td>
                <td className="num">{fmt(t.revenue / t.orders, "money")}</td>
                <td className="num">{fmt(t.newCustomers / t.orders, "pct")}</td>
                <td className="num">{t.days / t.orders < 0.05 ? "same day" : (t.days / t.orders).toFixed(1)}</td>
              </tr>
            ))}
            {!s.top.length && <tr><td colSpan={7} className="muted">No journeys yet. They appear once the pixel is installed and orders come in.</td></tr>}
          </tbody>
        </DataTable></MoreRows>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-1">Who starts journeys and who closes them<InfoTip term="firstLast" /></h2>
          <p className="muted mb-2 text-xs">Rows: first touch. Columns: last touch before buying. Click a number to see those orders.</p>
          <DataTable>
            <thead><tr><th>First \ Last</th>{lastChannels.map((l) => <th key={l} className="num"><ChannelLink channel={l} keep={keep} /></th>)}</tr></thead>
            <tbody>
              {firstChannels.map((fc) => {
                const row = s.firstLast.get(fc)!;
                const max = Math.max(...[...s.firstLast.values()].flatMap((m) => [...m.values()]));
                return (
                  <tr key={fc}>
                    <td><ChannelLink channel={fc} keep={keep} /></td>
                    {lastChannels.map((l) => {
                      const v = row.get(l) ?? 0;
                      return <td key={l} className="num" style={{ background: v ? `color-mix(in srgb, var(--series-1) ${Math.round((v / max) * 45)}%, transparent)` : undefined }}>{v ? <Link className="rec-link" href={here({ path: null, first: fc, last: l, page: null }) + "#orders"} title={`Orders that started with ${channelLabel(fc)} and ended with ${channelLabel(l)}`}>{v}</Link> : ""}</td>;
                    })}
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </section>
        <ChartCard title="Touchpoints before buying" info="Orders with a journey, grouped by how many tracked visits came before the order (in the click window)." summary={`${fmt(s.withTouches, "int")} orders`}>
          <ServerColumns ariaLabel="Touchpoints before buying" height={260} format="int" items={s.lengths.map((l) => ({ key: l.touches, label: `${l.touches} touchpoint${l.touches === "1" ? "" : "s"}`, tick: l.touches, value: l.orders, tip: [`${fmt(l.orders, "int")} orders · ${fmt(s.withTouches ? l.orders / s.withTouches : 0, "pct")}`] }))} />
        </ChartCard>
      </div>

      {ttc.length > 0 && (
        <section className="card p-4">
          <h2 className="section mb-2">Time from first visit to purchase<InfoTip term="timeToConvert" /></h2>
          <ServerColumns ariaLabel="Time from first visit to purchase" height={180} format="int" items={ttc.map((t) => ({ key: t.bucket, label: t.bucket.slice(2), value: Number(t.orders), tip: [`${fmt(Number(t.orders), "int")} orders · ${fmt(Number(t.orders) / Math.max(1, ttc.reduce((a, x) => a + Number(x.orders), 0)), "pct")}`] }))} />
          <p className="muted mt-1 text-xs">Only orders our pixel saw. Long gaps mean a longer click window gives a fairer picture.</p>
        </section>
      )}

      <section id="orders" className="card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="section">
            {selPath ? <span className="flex flex-wrap items-center gap-2">Orders that followed <Path chs={selPath.split(">")} keep={keep} /></span>
              : selFirst || selLast ? <>Orders that started with {selFirst ? channelLabel(selFirst) : "any channel"} and ended with {selLast ? channelLabel(selLast) : "any channel"}</>
              : "Recent orders"}
          </h2>
          <span className="muted text-sm">{fmt(listed.length, "int")} orders</span>
          {filtered && <Link href={here({ path: null, first: null, last: null, page: null }) + "#orders"} className="rec-link ml-auto text-sm">Show all</Link>}
        </div>
        <MoreRows><DataTable>
          <thead><tr>{isOwner && <th className="sel-cell"><SelectAll kind="order" ids={shown.map((p) => p.orderId)} label="Tick every order shown" /></th>}<th>Order</th><th>When</th><th className="num">Net sales</th><th>Customer</th><th>Journey</th><th /></tr></thead>
          <tbody>
            {shown.map((p) => {
              const who = people.get(p.orderId);
              return (
                <tr key={p.orderId}>
                  {isOwner && <td className="sel-cell"><SelectBox kind="order" id={p.orderId} label={`Tick order ${p.name}`} /></td>}
                  <td><Link className="rec-link" href={orderHref(p.orderId)}>{p.name}</Link></td>
                  <td className="whitespace-nowrap">{when(p.ts)}</td>
                  <td className="num">{fmt(p.netSales, "money")}</td>
                  <td className="max-w-[14rem]">
                    {isOwner && who?.customerId ? <Link className="rec-link truncate" href={customerHref(who.customerId)}>{who.name || "Customer"}</Link> : <span className="muted">{p.customerId ? (isOwner ? "Customer" : "") : "Guest"}</span>}
                    <span className="muted block text-xs">{who?.index && who.total ? (who.total === 1 ? "1st order" : `${ordinal(who.index)} of ${who.total} orders`) : p.isFirstOrder ? "1st order" : "Returning"}</span>
                  </td>
                  <td>{p.channels.length ? <Path chs={collapse(p.channels)} keep={keep} /> : <span className="muted">No tracked visits</span>}</td>
                  <td className="whitespace-nowrap text-xs"><Link className="rec-link" href={`/journeys${qs(f, { order: p.orderId })}`}>Full journey</Link></td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={isOwner ? 7 : 6} className="muted">No orders.</td></tr>}
          </tbody>
        </DataTable></MoreRows>
        {listed.length > PER && (
          <div className="mt-2 flex items-center gap-3 text-sm">
            {pg > 1 && <Link className="rec-link" href={here({ page: String(pg - 1) }) + "#orders"}>Newer</Link>}
            <span className="muted">{(pg - 1) * PER + 1}–{Math.min(pg * PER, listed.length)} of {fmt(listed.length, "int")}</span>
            {pg * PER < listed.length && <Link className="rec-link" href={here({ page: String(pg + 1) }) + "#orders"}>Older</Link>}
          </div>
        )}
      </section>
    </Shell>
  );
}

// Event types worth a word in a visit's one-line summary, in funnel order.
const ACTIONS: [string, string][] = [
  ["product_viewed", "viewed products"], ["collection_viewed", "viewed collections"], ["search_submitted", "searched"], ["add_to_cart", "added to cart"],
  ["remove_from_cart", "removed from cart"], ["cart_viewed", "viewed cart"], ["discount_tried", "tried a code"], ["checkout_started", "started checkout"],
  ["checkout_completed", "purchased"], ["rage_click", "rage clicks"], ["js_error", "page errors"],
];
const NOISE = new Set(["web_vitals", "web_vital", "session_start", "scroll", "page_hidden", "engaged"]);

function visitSummary(events: { type: string; path: string | null }[]) {
  const pages: string[] = [];
  for (const e of events) if (e.type === "page_view" && e.path && pages[pages.length - 1] !== e.path) pages.push(e.path);
  const n = new Map<string, number>();
  for (const e of events) n.set(e.type, (n.get(e.type) ?? 0) + 1);
  const acts = ACTIONS.filter(([k]) => n.get(k)).map(([k, w]) => (n.get(k)! > 1 && !["purchased", "started checkout", "added to cart"].includes(w) ? `${w} (${n.get(k)})` : w));
  return { pages, acts, clicks: n.get("click") ?? 0 };
}

async function Timeline({ sp, orderId, visitorId, back }: { sp: SP; orderId: string | null; visitorId: string | null; back: string }) {
  const f = await getFilters(sp);
  const keep = qs(f);
  const [t, { isOwner }] = await Promise.all([timeline({ orderId: orderId ?? undefined, visitorId: visitorId ?? undefined }), ownerState()]);
  const o = t.order;
  const urls = await firstUrls(t.sessions.map((x) => x.id));
  // Shopify's record of the visits, for orders our tracking missed (or to compare with).
  const shop = (o?.visits ?? null) as ShopifyVisits | null;
  const shopVisits = !t.sessions.length && shop ? ([["First visit", shop.first], ["Last visit", shop.last]] as const).filter(([, v]) => v && !(v === shop.last && shop.first && v.at === shop.first.at)) : [];
  const shopVisit = (v: ShopifyVisit): Visit => {
    let u: URL; try { u = new URL(v.url || "/", "https://syruvia.com"); } catch { u = new URL("https://syruvia.com/"); }
    for (const [k, x] of Object.entries(v.utm ?? {})) u.searchParams.set(`utm_${k}`, x);
    const c = classifyLanding({ url: u.toString(), referrer: v.ref });
    return { at: new Date(v.at), url: u.toString(), ref: v.ref, source: c.source, medium: c.medium, campaign: c.campaign, content: c.content, term: c.term, from: "shopify" };
  };
  const googleSearch = await visitSearches(t.sessions.map((x) => x.id));
  const src = await visitSources([
    ...t.sessions.map((x) => ({ key: x.id, channel: x.channel, adId: x.adId, visit: { at: x.startedAt, url: urls.get(x.id) ?? (x.landingPage ? `https://syruvia.com${x.landingPage}` : null), ref: x.referrer, source: x.source, medium: x.medium, campaign: x.campaign, content: x.content, term: x.term, from: "pixel" as const } })),
    ...shopVisits.map(([k, v]) => { const vv = shopVisit(v!); return { key: `shop:${k}`, channel: classifyLanding({ url: vv.url ?? "https://syruvia.com/", referrer: vv.ref }).channel, visit: vv }; }),
  ], keep);
  const cust = o && isOwner ? await customerSummary(o.customerId) : null;
  // The latest visit of each channel explains that channel's credit: which partner, campaign or ad.
  const lastSource = new Map<string, VisitSource>();
  for (const x of t.sessions) { const v = src.get(x.id); if (v) lastSource.set(x.channel, v); }
  for (const [k, v] of shopVisits) { const vv = shopVisit(v!); const ch = classifyLanding({ url: vv.url ?? "https://syruvia.com/", referrer: vv.ref }).channel; const y = src.get(`shop:${k}`); if (y && !lastSource.has(ch)) lastSource.set(ch, y); }
  const firstAt = t.sessions[0]?.startedAt ?? (shop?.first?.at ? new Date(shop.first.at) : null);
  const lagDays = o && firstAt ? (+o.processedAt - +firstAt) / 86_400_000 : null;
  const devices = new Set(t.sessions.map((x) => x.device).filter(Boolean)).size;

  return (
    <Shell path="/journeys" sp={sp}>
      <BackLink parent={["Customer paths", back]} here={o ? `Journey to order ${o.name}` : "Visitor journey"} />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>{o ? <>Journey to order <Link className="rec-link" href={orderHref(o.id)}>{o.name}</Link></> : "Visitor journey"}</PageTitle>
        {o && <span className="muted text-sm">{when(o.processedAt)} · {o.channelName}</span>}
      </div>

      {o && (
        <section className="kpis grid-cols-2 md:grid-cols-4">
          {cust ? <Tile label="Customer" value={cust.name ?? "Customer"} href={customerHref(cust.id)} sub={`${o.customerOrderIndex === 1 && cust.orders === 1 ? "1st order" : `${ordinal(o.customerOrderIndex)} of ${cust.orders} orders`} · ${fmt(cust.lifetime, "money")} lifetime`} />
            : <Tile label="Customer" value={o.customerId ? (isOwner ? "Customer" : "Sign in to see") : "Guest"} sub={o.isFirstOrder ? "1st order" : `order ${o.customerOrderIndex} for this customer`} />}
          <Tile label="Order" value={fmt(Number(o.netSales), "money")} href={orderHref(o.id)} sub={`net sales · ${o.lines.reduce((a, l) => a + l.quantity, 0)} item${o.lines.reduce((a, l) => a + l.quantity, 0) === 1 ? "" : "s"}${o.discountCodes.length ? ` · ${o.discountCodes.join(", ")}` : ""}`} />
          <Tile label="Time to order" value={lagDays == null ? "–" : lagDays < 1 ? "same day" : `${Math.round(lagDays)} days`} sub={firstAt ? `from first visit · ${t.sessions.length || shopVisits.length} visit${(t.sessions.length || shopVisits.length) === 1 ? "" : "s"}${devices > 1 ? ` on ${devices} devices` : ""}` : "no visits found"} />
          <Tile label="Survey answer" value={t.survey?.answer ?? "–"} sub={t.survey ? "post-purchase survey" : "no answer"} />
        </section>
      )}

      {o && (
        <div className="grid gap-4 md:grid-cols-2">
          <Panel title="Items" pad>
            <ul className="space-y-1 text-sm">{o.lines.map((l) => <li key={l.id}>{l.quantity} × <Link className="rec-link" href={productHref(l)}>{l.title}</Link>{l.variant ? <span className="muted"> · {l.variant}</span> : ""}</li>)}</ul>
          </Panel>
          <Panel title={<>Credit for this order<InfoTip label="Our model's credit" text="How this order is shared between the channels clicked in the 30 days before it, by our model. The shares add up to 100%." /></>} right={<span>Our model, 30-day window</span>} pad>
            <ul className="space-y-1 text-sm">{o.credits.sort((a, b) => b.weight - a.weight).map((c) => <li key={c.id} className="flex flex-wrap items-baseline gap-x-1"><ChannelLink channel={c.channel} keep={keep} /><SourceBits x={lastSource.get(c.channel)} /><span className="-ml-1">: {fmt(c.weight, "pct")}</span> <span className="muted">({fmt(Number(c.revenue), "money")})</span></li>)}</ul>
            {!o.credits.length && <div className="muted text-sm">Not credited yet.</div>}
          </Panel>
        </div>
      )}

      <Panel title={<>{t.sessions.length ? `${t.sessions.length} ${t.sessions.length === 1 ? "visit" : "visits"}${t.visitors.length > 1 ? ` across ${t.visitors.length} browsers` : ""}` : shopVisits.length ? "Visits (Shopify's record)" : "Visits"}</>}
        right={t.sessions.length ? <span>Click a source to see everything else it brought in</span> : undefined} pad>
        {!t.sessions.length && !shopVisits.length && <p className="muted text-sm">No visits were recorded for this {o ? "order" : "visitor"}.</p>}
        {!t.sessions.length && shopVisits.length > 0 && (
          <>
            <p className="muted mb-3 text-xs">Our tracking did not see this shopper; Shopify kept their first and last visit.</p>
            <ol className="space-y-3">{shopVisits.map(([k, v]) => { const x = src.get(`shop:${k}`); const vv = shopVisit(v!); const ch = classifyLanding({ url: vv.url ?? "https://syruvia.com/", referrer: vv.ref }).channel; return (
              <li key={k} className="text-sm"><span className="font-medium">{k}: {when(vv.at)}</span> · <ChannelLink channel={ch} keep={keep} /><SourceBits x={x} />
                <div className="muted truncate text-xs">Landed on {(() => { try { return new URL(vv.url ?? "/", "https://syruvia.com").pathname; } catch { return String(vv.url ?? "/").split("?")[0].slice(0, 120); } })()}{vv.ref ? ` from ${vv.ref}` : ""}</div></li>
            ); })}</ol>
          </>
        )}
        <ol className="relative space-y-4 border-l border-[var(--border)] pl-5">
          {t.sessions.map((x) => {
            const sum = visitSummary(x.events);
            const shown = x.events.filter((e) => !NOISE.has(e.type));
            return (
              <li key={x.id}>
                <span className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ${x.orderId ? "bg-[var(--series-3)]" : "bg-[var(--series-1)]"}`} aria-hidden />
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-medium">{when(x.startedAt)}</span>
                  <ChannelLink channel={x.channel} keep={keep} />
                  <SourceBits x={src.get(x.id)} />
                  {searchShort(googleSearch.get(x.id)) && <span className="text-xs">{searchShort(googleSearch.get(x.id))}</span>}
                  <span className="muted text-xs">{x.device ?? ""} · {fmt(x.engagedMs / 1000, "duration")} engaged · reached &quot;{STEP[x.maxStep] ?? "Visited"}&quot;</span>
                  <Link href={`/site/sessions/${x.id}`} className="rec-link text-xs">Open visit</Link>
                  {x.orderId && <Link href={orderHref(x.orderId)} className="rec-link text-xs font-medium">Purchased: open order</Link>}
                </div>
                <div className="mt-0.5 text-xs">
                  <span className="muted">{sum.pages.length} page{sum.pages.length === 1 ? "" : "s"}: </span>
                  {sum.pages.slice(0, 6).join(" → ")}{sum.pages.length > 6 ? ` → … (${sum.pages.length - 6} more)` : ""}
                </div>
                {(sum.acts.length > 0 || sum.clicks > 0) && <div className="muted text-xs">{[...sum.acts, sum.clicks ? `${sum.clicks} clicks` : ""].filter(Boolean).join(" · ")}</div>}
                {shown.length > 0 && (
                  <details className="mt-1 text-xs">
                    <summary className="muted cursor-pointer">All {shown.length} events</summary>
                    <ul className="mt-1 space-y-0.5 pl-2">
                      {shown.map((e, i) => <li key={i}><span className="muted tabular-nums">{new Date(e.ts).toLocaleTimeString("en-US", { timeZone: STORE_TZ })}</span> {e.type.replace(/_/g, " ")} {e.path ?? ""}</li>)}
                    </ul>
                  </details>
                )}
              </li>
            );
          })}
        </ol>
      </Panel>

      {t.orders.length > 1 && (
        <Panel title="All orders from this person" pad>
          <ul className="space-y-0.5 text-sm">{t.orders.map((x) => <li key={x.id}><Link className="rec-link" href={orderHref(x.id)}>{x.name}</Link> · {when(x.processedAt)} · {fmt(Number(x.netSales), "money")} · <Link className="rec-link" href={`/journeys${qs(f, { order: x.id })}`}>journey</Link></li>)}</ul>
        </Panel>
      )}
    </Shell>
  );
}

/** "· Impact partner 4785823" or "· Campaign › Ad set › Ad", each linking to its own page. */
function SourceBits({ x }: { x?: VisitSource }) {
  if (!x) return null;
  if (x.ads.length) return <span className="flex flex-wrap items-center gap-x-1 text-sm"><span className="muted">·</span>{x.ads.map((a, i) => <span key={i} className="flex items-center gap-x-1">{i > 0 && <span className="muted">›</span>}<Link className="rec-link" href={a.href}>{a.name}</Link></span>)}</span>;
  if (x.source.key === "unknown") return null;
  return <span className="text-sm"><span className="muted">· </span>{x.href ? <Link className="rec-link" href={x.href}>{x.source.label}</Link> : x.source.label}{x.source.note ? <span className="muted text-xs"> ({x.source.note})</span> : null}</span>;
}
