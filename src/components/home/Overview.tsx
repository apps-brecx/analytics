import Link from "next/link";
import { Delta } from "@/components/Card";
import { Panel } from "@/components/Panel";
import type { TermKey } from "@/lib/glossary";
import { BLOCK_NAMES, type OverviewType } from "@/lib/home-layout";
import {
  adOverview, buyingTimes, channelSales, emailOverview, firstPages, googleSearches, leaving, paths, productLists, repeatFacts, salesByState, todo, trackingStart, type OverviewOpts,
} from "@/lib/home-overview";
import { SEARCH_GROUPS, adSentence, bars, channelState, emailCountsOnly, emailSentence, health, int, lastWeek, openTrend, pct, searchSentence, usd, usd2, type Tone } from "@/lib/overview";
import type { Totals } from "@/lib/metrics";
import { todayKey } from "@/lib/tz";
import { ChannelsPanel } from "./ChannelsPanel";
import { DayBars, LeavingPanel, PathsPanel, ProductsPanel, Rows, StatesPanel, TimesPanel, TodoList } from "./OverviewParts";
import { Dot, Say } from "./OverviewBits";

type Props = { type: OverviewType; o: OverviewOpts; totals: Totals; prev: Totals | null; keep: string };

/** One overview section of Home, worked out on the server and streamed in. Its figures follow the same rules as the page it links to. */
export async function OverviewPanel(p: Props) {
  try { return await section(p); } catch (e) {
    // One section that can't be worked out must not take the rest of Home with it.
    console.error(`[home] ${p.type}:`, e);
    return <Panel title={BLOCK_NAMES[p.type]}><p className="muted px-4 py-3 text-sm">This section could not load. Refresh the page to try again.</p></Panel>;
  }
}

// The sections are called, not rendered as elements, so a failure in one lands in the catch above.
async function section({ type, o, totals, prev, keep }: Props) {
  switch (type) {
    case "todo": return TodoPanel({ keep });
    case "channels": return <ChannelsPanel data={await channelSales(o)} keep={keep} model={o.model} />;
    case "emailCard": return EmailCard({ o, keep });
    case "metaCard": return AdCard({ slug: "meta", o, totals, keep });
    case "googleCard": return AdCard({ slug: "google", o, totals, keep });
    case "leaving": return <LeavingPanel data={await leaving(o)} keep={keep} />;
    case "paths": {
      const [d, since] = await Promise.all([paths(o), trackingStart()]);
      return <PathsPanel data={d} keep={keep} since={since && since > o.range.from ? since : null} />;
    }
    case "searches": return SearchesPanel({ o });
    case "firstPages": return FirstPagesPanel({ o, keep });
    case "products": return <ProductsPanel data={await productLists(o)} keep={keep} compared={Boolean(o.compareRange)} />;
    case "customers": return CustomersPanel({ o, totals, prev, keep });
    case "states": return <StatesPanel data={await salesByState(o)} compared={Boolean(o.compareRange)} />;
    case "times": return <TimesPanel data={await buyingTimes(o)} />;
  }
}

export function OverviewSkeleton({ type }: { type: OverviewType }) {
  return <Panel title={BLOCK_NAMES[type]}><p className="muted px-4 py-3 text-sm">Loading…</p></Panel>;
}

const Open = ({ href, children = "Open" }: { href: string; children?: React.ReactNode }) => <Link className="link font-medium" href={href}>{children}</Link>;

// ------------------------------------------------------------------ what to do next

async function TodoPanel({ keep }: { keep: string }) {
  const d = await todo();
  return (
    <Panel fill title="What to do next" right={<Open href={`/insights${keep}`}>All alerts</Open>} infoText="What the last nightly check found, most important first. The dollar figure is a rough guess of the weekly sales at stake. Click a line to see what happened and what to do.">
      {d?.items.length ? <TodoList items={d.items} /> : <p className="muted px-4 py-3 text-sm">{d ? "Nothing needs you today." : "The first list is written tonight."}</p>}
    </Panel>
  );
}

// ------------------------------------------------------------------ one card per marketing channel

type Num = { label: string; value: string; info?: TermKey; now?: number; was?: number | null; good?: "up" | "down" | "neutral"; note?: string; tone?: "up" | "down" };
type HealthRow = { label: string; value: string; note?: string; tone: Tone };

function ChannelCard({ title, state, href, say, nums, chart, rows }: { title: string; state: { tone: Tone; label: string }; href: string; say: string; nums: Num[]; chart: React.ReactNode; rows: HealthRow[] }) {
  return (
    <section className="card flush ov-card min-w-0">
      <div className="panel-head"><h2 className="section">{title}</h2><div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"><span className="ov-state"><Dot tone={state.tone} />{state.label}</span><Open href={href} /></div></div>
      <div className="ov-body">
      <Say text={say} />
      <div className="ov-nums">
        {nums.map((x) => (
          <div key={x.label}>
            <div className="ov-sub">{x.label}</div>
            <div className={`ov-v ${x.tone === "up" ? "text-[var(--good-text)]" : x.tone === "down" ? "text-[var(--bad-text)]" : ""}`}>{x.value}</div>
            <div className="text-xs">{x.now != null && !!x.was && <><Delta value={x.now} prev={x.was} good={x.good} /> </>}<span className="muted">{x.note}</span></div>
          </div>
        ))}
      </div>
      {chart}
      <div className="ov-mh ov-line">Health</div>
      <div className="ov-health">{rows.map((r) => (
        <div key={r.label} className="ov-kv"><span className="ov-dotted"><Dot tone={r.tone} />{r.label}</span><span className="ov-n"><b>{r.value}</b>{r.note && <span className="muted"> {r.note}</span>}</span></div>
      ))}</div>
      </div>
    </section>
  );
}

const rate = (a: number, b: number) => (b ? a / b : null);
const wasNote = (v: number | null | undefined, f: (x: number) => string) => (v == null ? undefined : `was ${f(v)}`);

async function AdCard({ slug, o, totals, keep }: { slug: "meta" | "google"; o: OverviewOpts; totals: Totals; keep: string }) {
  const { now, was } = await adOverview(slug, o);
  const t = now.totals, b = was?.totals ?? null, name = slug === "meta" ? "Meta" : "Google", title = `${name} Ads`, href = `/marketing/${slug}${keep}`;
  const breakEven = totals.breakEvenRoas ?? 0, needs = breakEven ? `needs ${usd2(breakEven)}` : undefined;
  const fig = (x: typeof t) => ({ sales: x.revenue, spend: x.spend, profit: x.profit, orders: x.orders, newOrders: x.newOrders, impressions: x.impressions, clicks: x.clicks });
  const days = now.series.map((d) => ({ day: d.day, sales: d.revenue, spend: d.spend })), week = lastWeek(days), net = t.profit - t.spend;
  const per = rate(t.revenue, t.spend), ctr = rate(t.clicks, t.impressions), cpc = rate(t.spend, t.clicks), cac = rate(t.spend, t.newOrders);
  const p = b && { ctr: rate(b.clicks, b.impressions), cpc: rate(b.spend, b.clicks), cac: rate(b.spend, b.newOrders) };
  const rows: HealthRow[] = [
    ...(week ? [{ label: "Last 7 days, per $1", value: usd2(week.last), note: needs, tone: (breakEven ? (week.last >= breakEven ? "good" : "bad") : "none") as Tone }] : []),
    { label: "People who click", value: ctr == null ? "–" : pct(ctr, 2), note: wasNote(p?.ctr, (v) => pct(v, 2)), tone: health(ctr, p?.ctr ?? null) },
    { label: "Cost per click", value: cpc == null ? "–" : usd2(cpc), note: wasNote(p?.cpc, usd2), tone: health(cpc, p?.cpc ?? null, "down") },
    { label: "New customers", value: int(t.newOrders), note: wasNote(b?.newOrders, int), tone: health(t.newOrders, b?.newOrders ?? null) },
    { label: "New customer cost", value: cac == null ? "–" : usd2(cac), note: wasNote(p?.cac, usd2), tone: health(cac, p?.cac ?? null, "down") },
    { label: `${name} takes credit for`, value: usd(t.platValue), note: "in sales", tone: "none" },
  ];
  return (
    <ChannelCard title={title} state={channelState(net, t.spend, t.revenue)} href={href} say={adSentence(fig(t), b && fig(b), breakEven, week)}
      nums={[
        { label: "Sales", value: usd(t.revenue), now: t.revenue, was: b?.revenue, note: wasNote(b?.revenue, usd) },
        { label: "Spend", value: usd(t.spend), now: t.spend, was: b?.spend, good: "neutral", note: wasNote(b?.spend, usd) },
        { label: "Sales per $1 spent", value: per == null ? "–" : usd2(per), note: needs },
        { label: "Profit after ads", value: usd(net), tone: net < 0 ? "down" : "up", note: b ? wasNote(b.profit - b.spend, usd) : undefined },
      ]}
      chart={days.length > 1 ? <DayBars {...bars(days, ["sales", "spend"])} spend /> : null} rows={rows} />
  );
}

async function EmailCard({ o, keep }: { o: OverviewOpts; keep: string }) {
  const { now, was, days, opens, list } = await emailOverview(o);
  const net = now.profit - now.spend, r = (a: number, b: number) => rate(a, b);
  const open = r(now.opens, now.sent), click = r(now.clicks, now.sent), left = r(now.unsubs, now.sent);
  const p = was && was.sent ? { open: r(was.opens, was.sent), click: r(was.clicks, was.sent), left: r(was.unsubs, was.sent) } : null;
  const pct2 = (v: number) => pct(v, 2);
  const counts = emailCountsOnly(o.range, todayKey(), now.opens, now.sent);
  const share = (label: string, n: number, v: number | null, f: (x: number) => string, before: number | null | undefined, up?: "down"): HealthRow => counts
    ? { label, value: int(n), note: "from all recent emails", tone: "none" }
    : { label, value: v == null ? "–" : f(v), note: wasNote(before, f), tone: health(v, before ?? null, up) };
  const rows: HealthRow[] = [
    { label: "People on your list", value: list ? int(list.email) : "–", tone: "none" },
    { label: "New people on the list", value: now.joined == null ? "–" : int(now.joined), note: wasNote(was?.joined, int), tone: health(now.joined, was?.joined ?? null) },
    share("Emails opened", now.opens, open, pct, p?.open),
    share("Emails clicked", now.clicks, click, pct2, p?.click),
    share(counts ? "Unsubscribed" : "Unsubscribed, per email", now.unsubs, left, pct2, p?.left, "down"),
    { label: "Texts", value: now.texts ? `${int(now.texts)} sent` : "None sent", note: list ? `${int(list.sms)} signed up` : undefined, tone: "none" },
  ];
  return (
    <ChannelCard title="Email and texts" state={channelState(net, now.spend, now.sales)} href={`/email${keep}`} say={emailSentence({ now: now.sales, was: was?.sales ?? null }, now.share, openTrend(opens))}
      nums={[
        { label: "Sales", value: usd(now.sales), now: now.sales, was: was?.sales, note: wasNote(was?.sales, usd) },
        { label: "Orders", value: int(now.orders), now: now.orders, was: was?.orders, note: wasNote(was?.orders, int) },
        { label: "Share of all sales", value: pct(now.share, 0), note: wasNote(was?.share, (v) => pct(v, 0)) },
        { label: "Profit after cost", value: usd(net), tone: net < 0 ? "down" : "up", note: was ? wasNote(was.profit - was.spend, usd) : undefined },
      ]}
      chart={days.length > 1 ? <DayBars {...bars(days, ["sales"])} /> : null} rows={rows} />
  );
}

// ------------------------------------------------------------------ website

async function SearchesPanel({ o }: { o: OverviewOpts }) {
  const rows = await googleSearches(o), max = Math.max(1, ...rows.map((r) => r.visits));
  return (
    <Panel fill title="What people searched on Google" infoText="Visits from Google, ads and unpaid, by what the person had searched for. Google keeps some searches private.">
      <Say text={searchSentence(rows)} />
      <div className="ov-row ov-gs is-head"><span>They searched for</span><span /><span className="ov-n">Visits</span><span className="ov-n">Orders</span><span className="ov-n">Sales</span></div>
      {rows.map((r) => (
        <div key={r.group} className="ov-row ov-gs">
          <span className="ov-nm">{SEARCH_GROUPS[r.group]}</span><span><i className="ov-bar" style={{ width: `${(r.visits / max) * 100}%` }} /></span>
          <span className="ov-n">{int(r.visits)}</span><span className="ov-n">{r.orders} <span className="muted">{r.visits ? pct(r.orders / r.visits) : ""}</span></span><span className="ov-n font-semibold">{usd(r.sales)}</span>
        </div>
      ))}
      <p className="ov-note">Google doesn&apos;t always tell us the search.</p>
    </Panel>
  );
}

async function FirstPagesPanel({ o, keep }: { o: OverviewOpts; keep: string }) {
  const { rows, store } = await firstPages(o), max = Math.max(0.0001, ...rows.slice(0, 5).map((r) => r.bought / r.visits));
  return (
    <Panel fill title="First pages people land on" right={<Open href={`/site/pages${keep}`}>All pages</Open>} info="landingPages">
      <div className="ov-row ov-land is-head"><span>Page</span><span className="ov-n">Visits</span><span className="ov-wide">Visits that bought</span><span className="ov-narrow">Bought</span><span className="ov-n">Sales</span></div>
      <Rows few={5}>{rows.map((r) => {
        const x = r.bought / r.visits;
        return (
          <div key={r.path} className="ov-row ov-land">
            <span className="ov-nm" title={r.path}>{r.name}</span><span className="ov-n">{int(r.visits)}</span>
            <span className="flex items-center gap-2"><b className={`w-12 font-semibold tabular-nums ${store && x < store / 2 ? "text-[var(--bad-text)]" : ""}`}>{pct(x)}</b><i className="ov-bar" style={{ width: `${Math.min(1, x / max) * 48}px` }} /></span>
            <span className="ov-n">{usd(r.sales)}</span>
          </div>
        );
      })}</Rows>
      {!rows.length && <p className="muted px-4 py-3 text-sm">No visits in these dates.</p>}
      {store != null && <p className="ov-note">The whole store turns {pct(store)} of visits into orders.</p>}
    </Panel>
  );
}

// ------------------------------------------------------------------ customers

async function CustomersPanel({ o, totals: t, prev: p, keep }: { o: OverviewOpts; totals: Totals; prev: Totals | null; keep: string }) {
  const f = await repeatFacts(o.channels), all = Math.max(1, t.newRevenue + t.returningRevenue), back = t.orders - t.newCustomers;
  const sides = [
    { name: "New", color: "var(--series-1)", sales: t.newRevenue, was: p?.newRevenue, n: t.newCustomers, nWas: p?.newCustomers },
    { name: "Returning", color: "var(--series-3)", sales: t.returningRevenue, was: p?.returningRevenue, n: t.returningCustomers, nWas: p?.returningCustomers },
  ];
  const facts = [
    { label: "Average order, new", value: t.newCustomers ? usd2(t.newRevenue / t.newCustomers) : "–" },
    { label: "Average order, returning", value: back > 0 ? usd2(t.returningRevenue / back) : "–" },
    { label: "Ad cost per new customer", value: t.newCustomers ? usd2(t.ncac) : "–", note: p?.ncac ? `was ${usd2(p.ncac)}` : undefined },
    { label: "Customers who ever bought again", value: f.again == null ? "–" : pct(f.again, 0) },
  ];
  return (
    <Panel fill title="New and returning customers" right={<Open href={`/customers${keep}`} />} infoText="New = the customer's first order with the store. Returning = every later order. Sales are net sales, the same as the tile at the top.">
      <div className="ov-split" aria-hidden><i style={{ width: `${(Math.max(0, t.newRevenue) / all) * 100}%`, background: sides[0].color }} /><i style={{ flex: 1, background: sides[1].color }} /></div>
      {sides.map((s) => (
        <div key={s.name} className="ov-cust">
          <div className="ov-sub"><i style={{ background: s.color }} />{s.name}</div>
          <div className="kpi-v">{usd(s.sales)}</div>
          <div className="text-xs"><Delta value={s.sales} prev={s.was} /> <span className="muted">{int(s.n)} customers{s.nWas != null ? `, was ${int(s.nWas)}` : ""}</span></div>
        </div>
      ))}
      {facts.map((x) => <div key={x.label} className="ov-kv"><span>{x.label}</span><span className="ov-n"><b>{x.value}</b>{x.note && <span className="muted"> {x.note}</span>}</span></div>)}
      <Link href={`/customers/reorder${keep}`} className="ov-kv"><span>Due to buy again within 7 days</span><span className="ov-n link font-medium">{int(f.due)} customers</span></Link>
    </Panel>
  );
}
