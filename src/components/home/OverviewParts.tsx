"use client";
// The parts of Home's overview sections people can switch or point at. The figures come from the server (Overview.tsx).
import Link from "next/link";
import { cloneElement, useEffect, useRef, useState } from "react";
import { Delta } from "@/components/Card";
import { Panel } from "@/components/Panel";
import type { ChannelRow, ProductLine, ProductLists, States, StockLine, Todo } from "@/lib/home-overview";
import { BLOCKS, PAIRS, STEPS, WEEKDAYS, funnelSentence, int, pct, usd, worstStep, type PathCounts, type Times, type Who } from "@/lib/overview";
import { fmtDay } from "@/lib/days";
import SHAPES from "@/lib/us-states.json";
import { Say } from "./OverviewBits";

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([k, l]) => <button key={k} type="button" className={k === value ? "on" : ""} aria-pressed={k === value} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
const Open = ({ href, children }: { href: string; children: React.ReactNode }) => <Link className="link font-medium" href={href}>{children}</Link>;
/** Change against the comparison dates; "new" when there was nothing before. */
const Chg = ({ now, was }: { now: number; was: number | null }) => (was == null ? <span className="muted">–</span> : was <= 0 ? <span className="muted font-semibold">new</span> : <Delta value={now} prev={was} />);
const Bar = ({ share, bad = false }: { share: number; bad?: boolean }) => <i className="ov-bar" style={{ width: `${Math.min(100, share * 100)}%`, ...(share > 0 ? {} : { minWidth: 0 }), ...(bad ? { background: "var(--bad-text)" } : {}) }} />;

/**
 * A list with a few rows always shown. The others only show as far as the card has height to spare, so a card beside a
 * taller one fills up with more of its list instead of staying empty. They can't be tabbed to, as they may be out of sight.
 */
export function Rows({ few, children }: { few: number; children: React.ReactElement[] }) {
  const more = children.slice(few);
  return <>{children.slice(0, few)}{more.length > 0 && <div className="ov-extra">{more.map((x) => (x.type === Link ? cloneElement(x, { tabIndex: -1 }) : x))}</div>}</>;
}

// ------------------------------------------------------------------ what to do next

export function TodoList({ items }: { items: Todo["items"] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <ul className="ov-todo">
      {items.map((t, i) => (
        <li key={i}>
          <button type="button" aria-expanded={open === i} aria-controls={`todo-${i}`} onClick={() => setOpen(open === i ? null : i)}>
            <i className="ov-dot" style={{ background: `var(--st-${t.good ? "good" : t.severity === "high" ? "critical" : "warn"})` }} aria-hidden />
            <span><span className="ov-t">{t.title}</span><span className="ov-sub">{t.sub}</span></span>
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          {open === i && <div className="ov-more" id={`todo-${i}`}><p>{t.what}</p><p><b>Do this:</b> {t.action}</p></div>}
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ channels

type ChannelView = "sales" | "after" | "new";
const FEW = 6;
export function ChannelsPanel({ rows, keep }: { rows: ChannelRow[]; keep: string }) {
  const [view, setView] = useState<ChannelView>("sales"), [all, setAll] = useState(false);
  const of = (r: ChannelRow) => (view === "sales" ? r.sales : view === "after" ? r.after : r.newCustomers);
  const sorted = [...rows].sort((a, b) => of(b) - of(a)), max = Math.max(1, ...rows.map((r) => Math.abs(of(r))));
  return (
    <Panel fill title="Sales by channel" infoText="Where each order came from, by the model picked at the top. After ads = what is left of those orders after product, shipping and fees, minus what the channel cost."
      right={<><Seg label="Show" value={view} onChange={setView} options={[["sales", "Sales"], ["after", "Profit after ads"], ["new", "New customers"]]} /><Open href={`/marketing${keep}`}>All channels</Open></>}>
      <div className="ov-row ov-chan is-head"><span>Channel</span><span /><span className="ov-n">Sales</span><span className="ov-n">Change</span><span className="ov-n">Spend</span><span className="ov-n">{view === "new" ? "New cust." : "After ads"}</span></div>
      <Rows few={all ? sorted.length : FEW}>{sorted.map((r) => (
        <Link key={r.name} href={r.href} className="ov-row ov-chan">
          <span className="ov-nm">{r.name}</span><span><Bar share={Math.abs(of(r)) / max} bad={of(r) < 0} /></span>
          <span className={`ov-n ${view === "sales" ? "font-semibold" : ""}`}>{usd(r.sales)}</span><span className="ov-n"><Chg now={r.sales} was={r.was} /></span>
          <span className="ov-n muted">{r.spend ? usd(r.spend) : "–"}</span>
          <span className={`ov-n ${view !== "sales" ? "font-semibold" : ""} ${view !== "new" && r.after < 0 ? "text-[var(--bad-text)]" : ""}`}>{view === "new" ? int(r.newCustomers) : usd(r.after)}</span>
        </Link>
      ))}</Rows>
      {!rows.length && <p className="muted px-4 py-3 text-sm">No sales in these dates.</p>}
      <div className="ov-note flex justify-between gap-3">
        <span>After ads is profit on the orders placed in these dates, minus the spend. It can differ a little from the Profit tile, which also counts refunds of older orders.</span>
        {rows.length > FEW && <button type="button" className="link whitespace-nowrap font-medium" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ sales by day in a channel card

const step = (max: number) => { const p = 10 ** Math.floor(Math.log10(Math.max(1, max))); return [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= max) ?? max; };
const axis = (v: number) => (v >= 1000 ? `$${Number((v / 1000).toFixed(2))}k` : `$${Math.round(v)}`);

/** Bars for sales and, for ads, a line for spend. Pointing at a day shows its numbers. */
export function DayBars({ rows, unit, spend = false }: { rows: { label: string; v: number[] }[]; unit: "day" | "week"; spend?: boolean }) {
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(0), [at, setAt] = useState<number | null>(null);
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setW(el.clientWidth)); o.observe(el); return () => o.disconnect(); }, []);
  const H = 120, L = 40, R = 4, T = 6, B = 20, n = rows.length, max = step(Math.max(...rows.flatMap((r) => r.v))), bw = Math.max(1, (W - L - R) / n);
  const y = (v: number) => T + ((max - Math.max(0, v)) / max) * (H - T - B), every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(W / 80))));
  const tip = at == null ? null : rows[at];
  return (
    <>
      <div className="ov-mh">Sales{spend ? " and spend" : ""} by {unit}</div>
      <div className="ov-chart ov-bars" ref={box} style={{ minHeight: H }}>
        {W > 0 && (
          <svg height={H} width={W} viewBox={`0 0 ${W} ${H}`} fontSize="11" fill="var(--text-secondary)" role="img" aria-label={`Sales${spend ? " and spend" : ""} by ${unit}`}
            onPointerMove={(e) => setAt(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - L) / bw))))} onPointerLeave={() => setAt(null)}>
            {[0, max / 2, max].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--grid)" /><text x={L - 6} y={y(v) + 4} textAnchor="end">{axis(v)}</text></g>)}
            {rows.map((r, i) => { const gap = bw > 6 ? 2 : bw > 3 ? 1 : 0, h = H - B - y(r.v[0]); return h > 0.3 ? <rect key={i} x={L + i * bw + gap / 2} y={y(r.v[0])} width={bw - gap} height={h} rx={Math.min(2, h / 2)} fill="var(--series-1)" /> : null; })}
            {spend && <polyline points={rows.map((r, i) => `${(L + i * bw + bw / 2).toFixed(1)},${y(r.v[1]).toFixed(1)}`).join(" ")} fill="none" stroke="var(--series-2)" strokeWidth="2" strokeLinejoin="round" />}
            {rows.map((r, i) => (i % every === 0 && (i === 0 || n - i > every / 2) ? <text key={i} x={i ? L + i * bw + bw / 2 : L} y={H - 4} textAnchor={i ? "middle" : "start"}>{r.label.split(" to ")[0]}</text> : null))}
            {at != null && <rect x={L + at * bw} y={T} width={bw} height={H - T - B} fill="var(--text-primary)" opacity=".06" />}
          </svg>
        )}
        {tip && at != null && (
          <div className="ov-tip" style={at < n / 2 ? { left: L + (at + 1) * bw + 8 } : { right: W - (L + at * bw) + 8 }}>
            <b>{tip.label}</b>
            <div><span><i style={{ background: "var(--series-1)" }} />Sales</span><b>{usd(tip.v[0])}</b></div>
            {spend && <div><span><i style={{ background: "var(--series-2)" }} />Spend</span><b>{usd(tip.v[1])}</b></div>}
          </div>
        )}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ website

export function LeavingPanel({ data, keep }: { data: Record<Who, number[]>; keep: string }) {
  const [who, setWho] = useState<Who>("all"), s = data[who], worst = worstStep(s);
  return (
    <Panel fill title="Where shoppers leave" infoText="How many visits get to each step. The step in red loses the largest share of people who already had something in the cart."
      right={<><Seg label="Whose visits" value={who} onChange={setWho} options={[["all", "Everyone"], ["mobile", "Phone"], ["desktop", "Computer"]]} /><Open href={`/funnel${keep}`}>Open Funnel</Open></>}>
      <Say text={funnelSentence(who, data)} />
      {s[0] > 0 && (
        <div className="ov-fun" data-room={100}>
          {s.map((v, i) => (
            <div key={i} className="ov-step">
              <span className="ov-nm">{STEPS[i]}</span><span><i className="ov-fbar" style={{ width: `${(v / s[0]) * 100}%` }} /></span>
              <span className="ov-n"><b>{int(v)}</b> <span className="muted">{pct(v / s[0], v / s[0] < 0.1 ? 1 : 0)}</span></span>
              {i < 4 && <span className={`ov-lost ${i === worst ? "is-worst" : ""}`}>{int(Math.max(0, v - s[i + 1]))} left {i === 2 ? "with items in the cart" : i === 3 ? "during checkout" : "here"}{v ? ` (${Math.round(Math.max(0, 1 - s[i + 1] / v) * 100)}%)` : ""}</span>}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

const Bars = ({ names, values, total, f }: { names: string[]; values: number[]; total: number; f: (v: number) => React.ReactNode }) => (
  <>{values.map((v, i) => <div key={names[i]} className="ov-pb"><span>{names[i]}</span><span><Bar share={total ? v / total : 0} /></span><span className="ov-n">{f(v)}</span></div>)}</>
);

export function PathsPanel({ data, keep, since }: { data: { all: PathCounts; new: PathCounts; returning: PathCounts }; keep: string; since: string | null }) {
  const [who, setWho] = useState<"all" | "new" | "returning">("all"), { visits, wait } = data[who], total = visits.reduce((a, b) => a + b, 0);
  const f = (v: number) => <><b>{total ? Math.round((v / total) * 100) : 0}%</b> <span className="muted">{int(v)}</span></>;
  return (
    <Panel fill title="Path to purchase" infoText="For website orders whose visits we saw: how many visits the person made before buying and how long after the first one they bought."
      right={<><Seg label="Which customers" value={who} onChange={setWho} options={[["all", "Everyone"], ["new", "New"], ["returning", "Returning"]]} /><Open href={`/journeys${keep}`}>All paths</Open></>}>
      {total ? (
        <>
          <Say text={`**${Math.round((visits[0] / total) * 100)}%** of ${who === "all" ? "orders" : who === "new" ? "first orders" : "repeat orders"} come on the very first visit we see. **${Math.round(((wait[3] + wait[4]) / total) * 100)}%** take 3 days or more.`} />
          <div className="ov-mh">Visits before buying</div><Bars names={["1 visit", "2 visits", "3 visits", "4 or more"]} values={visits} total={total} f={f} />
          <div className="ov-mh">Time from first visit to order</div><Bars names={["Within an hour", "Same day", "1 to 3 days", "3 to 7 days", "Over a week"]} values={wait} total={total} f={f} />
          <p className="ov-note">{int(total)} orders where we saw the visits.{since && ` Tracking started ${fmtDay(since, false)}, so longer waits show up as time passes.`}</p>
        </>
      ) : <p className="muted px-4 py-3 text-sm">No orders with visits we saw in these dates.</p>}
    </Panel>
  );
}

// ------------------------------------------------------------------ products

const FEW_PRODUCTS = 5;
type ProductTab = Exclude<keyof ProductLists, "out">;
const TABS: [ProductTab, string][] = [["top", "Best sellers"], ["up", "Going up"], ["down", "Going down"], ["low", "Running out"]];
function Pic({ src }: { src: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <span className="ov-pic">{src ? <img src={`${src}${src.includes("?") ? "&" : "?"}width=80`} alt="" loading="lazy" width={34} height={34} /> : null}</span>;
}
export function ProductsPanel({ data, keep, compared }: { data: ProductLists; keep: string; compared: boolean }) {
  const [tab, setTab] = useState<ProductTab>("top"), low = tab === "low", href = (id: string) => `/products/${encodeURIComponent(id)}${keep}`;
  const heads = low ? ["In stock", "Lasts", "Sold", ""] : ["Sales", "Change", "Units", "Margin"], rows = data[tab];
  return (
    <Panel fill title="Products" infoText="The products picked by the tab, for the dates and sales channels at the top. Running out always looks at the last 30 days on every sales channel."
      right={<><Seg label="Which products" value={tab} onChange={setTab} options={TABS.filter(([k]) => compared || (k !== "up" && k !== "down"))} /><Open href={`/products${keep}`}>All products</Open></>}>
      <div className="ov-row ov-prod is-head"><span /><span>Product</span>{heads.map((h, i) => <span key={i} className="ov-n">{h}</span>)}</div>
      <Rows key={tab} few={FEW_PRODUCTS}>{low ? (rows as StockLine[]).map((r) => (
        <Link key={r.id} href={href(r.id)} className="ov-row ov-prod"><Pic src={r.image} /><span className="ov-nm">{r.title}</span><span className="ov-n font-semibold">{int(r.stock)}</span>
          <span className="ov-n">{r.days < 1 ? <span className="font-semibold text-[var(--bad-text)]">{r.stock < 1 ? "Out" : "Today"}</span> : <span className={r.days < 14 ? "font-semibold text-[var(--warn-text)]" : ""}>{r.days} {r.days === 1 ? "day" : "days"}</span>}</span><span className="ov-n muted">{int(r.sold)}</span><span /></Link>
      )) : (rows as ProductLine[]).map((r) => (
        <Link key={r.id} href={href(r.id)} className="ov-row ov-prod"><Pic src={r.image} /><span className="ov-nm">{r.title}</span><span className="ov-n font-semibold">{usd(r.sales)}</span>
          <span className="ov-n"><Chg now={r.sales} was={r.was} /></span><span className="ov-n">{int(r.units)}</span><span className="ov-n muted">{r.margin == null ? "–" : pct(r.margin, 0)}</span></Link>
      ))}</Rows>
      {!rows.length && <p className="muted px-4 py-3 text-sm">{low ? "Nothing runs out in the next 60 days." : "No products to show for these dates."}</p>}
      <p className="ov-note">{low ? `${data.out > 2 ? `${data.out} products are out of stock; these are the 2 that sold most, then the next to run out. ` : ""}How long the stock lasts at the speed it sold in the last 30 days, all sales channels together. Packs made to order are left out.` : tab === "top" ? "Margin is what is left after product cost, before shipping and ads." : "The biggest changes in dollars against the comparison dates."}</p>
    </Panel>
  );
}

// ------------------------------------------------------------------ where

const MAP = SHAPES as unknown as Record<string, [string, string, number, number]>;
const mix = (v: string, p: number) => `color-mix(in srgb, var(${v}) ${p}%, var(--surface-1))`;
const SHADE = [13, 27, 46, 68, 92];
/** Too small on the map for their letters. */
const NO_LETTERS = new Set(["DC", "DE", "RI", "CT", "NJ", "MD", "MA", "NH", "VT", "HI"]);
const NUDGE: Record<string, [number, number]> = { FL: [16, 0], LA: [-10, 0], MI: [10, 22], CA: [-6, 0], ID: [4, 0] };
const round = (v: number) => { const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, v)))); return Math.max(1, Math.round((v / p) * 2) / 2) * p; };
/** Where each darker shade starts: round amounts spread between nothing and the biggest state. */
export function shadeSteps(max: number): number[] { return [...new Set([0, ...[0.06, 0.15, 0.37, 0.6].map((x) => round(max * x))])]; }

export function StatesPanel({ data, compared }: { data: States; compared: boolean }) {
  const [view, setView] = useState<"sales" | "change">("sales"), [tip, setTip] = useState<{ s: string; x: number; y: number; w: number } | null>(null);
  const all = Object.entries(data.states), change = view === "change", steps = shadeSteps(Math.max(1, ...all.map(([, r]) => r.sales)));
  const level = (v: number) => { let i = 0; steps.forEach((x, k) => { if (v >= x) i = k; }); return SHADE[i + (SHADE.length - steps.length)]; };
  const diff = (s: string) => { const r = data.states[s]; return !r || r.was == null ? null : r.was > 0 ? r.sales / r.was - 1 : r.sales > 0 ? 1 : 0; };
  const fill = (s: string) => {
    const r = data.states[s];
    if (!r) return "var(--surface-2)";
    if (!change) return mix("--series-1", level(r.sales));
    const d = diff(s) ?? 0;
    return d > 0.25 ? mix("--series-1", 80) : d > 0.05 ? mix("--series-1", 38) : d >= -0.05 ? "var(--border)" : d >= -0.25 ? mix("--series-2", 38) : mix("--series-2", 80);
  };
  const strong = (s: string) => { const r = data.states[s]; return Boolean(r) && (change ? Math.abs(diff(s) ?? 0) > 0.25 : level(r.sales) >= 68); };
  const legend = change ? [["Down over 25%", mix("--series-2", 80)], ["Down", mix("--series-2", 38)], ["About the same", "var(--border)"], ["Up", mix("--series-1", 38)], ["Up over 25%", mix("--series-1", 80)]]
    : steps.map((v, i) => [i ? `${usd(v)}+` : `Under ${usd(steps[1] ?? 1)}`, mix("--series-1", SHADE[i + (SHADE.length - steps.length)])]);
  const top = [...all].sort((a, b) => (change ? Math.abs(b[1].sales - (b[1].was ?? 0)) - Math.abs(a[1].sales - (a[1].was ?? 0)) : b[1].sales - a[1].sales)).slice(0, 6);
  const t = tip && data.states[tip.s];
  return (
    <Panel fill title="Sales by state" infoText="Net sales by the state each order ships to, for the dates at the top. Point at a state for its numbers."
      right={compared ? <Seg label="Colour the map by" value={view} onChange={setView} options={[["sales", "Sales"], ["change", "Change"]]} /> : undefined}>
      <div className="ov-chart ov-map">
        <svg viewBox="0 0 975 610" role="img" aria-label={`Map of ${change ? "the change in sales" : "sales"} by state`}
          onPointerMove={(e) => { const s = (e.target as Element).getAttribute("data-s"), r = e.currentTarget.parentElement!.getBoundingClientRect(); setTip(s ? { s, x: e.clientX - r.left, y: e.clientY - r.top, w: r.width } : null); }} onPointerLeave={() => setTip(null)}>
          {Object.entries(MAP).map(([s, m]) => <path key={s} d={m[1]} data-s={s} fill={fill(s)} stroke="var(--surface-1)" strokeWidth="1.5" strokeLinejoin="round" />)}
          {Object.entries(MAP).filter(([s]) => !NO_LETTERS.has(s)).map(([s, m]) => <text key={s} x={m[2] + (NUDGE[s]?.[0] ?? 0)} y={m[3] + 6 + (NUDGE[s]?.[1] ?? 0)} textAnchor="middle" fontSize="16" fontWeight="500" pointerEvents="none" fill={strong(s) ? "#fff" : "var(--text-primary)"}>{s}</text>)}
        </svg>
        {tip && MAP[tip.s] && (
          <div className="ov-tip" style={{ top: Math.max(0, tip.y - 40), ...(tip.x < tip.w / 2 ? { left: tip.x + 14 } : { right: tip.w - tip.x + 14 }) }}>
            <b>{MAP[tip.s][0]}</b>
            {t ? <><div>Sales <b>{usd(t.sales)}</b></div>{t.was != null && <><div>Before <span>{usd(t.was)}</span></div><div>Change <Chg now={t.sales} was={t.was} /></div></>}<div>Orders <b>{int(t.orders)}</b></div><div>New customers <b>{int(t.newCustomers)}</b></div></> : <div>No orders</div>}
          </div>
        )}
      </div>
      <div className="ov-leg">{legend.map(([l, c]) => <span key={l}><i style={{ background: c }} />{l}</span>)}</div>
      <div className="ov-two">
        {[top.slice(0, 3), top.slice(3)].filter((x) => x.length).map((part, i) => (
          <div key={i}>
            <div className="ov-row ov-st is-head"><span>{change ? "Biggest changes" : "State"}</span><span className="ov-n">Orders</span><span className="ov-n">Sales</span><span className="ov-n">Change</span></div>
            {part.map(([s, r]) => <div key={s} className="ov-row ov-st"><span className="ov-nm">{MAP[s]?.[0] ?? s}</span><span className="ov-n">{int(r.orders)}</span><span className="ov-n font-semibold">{usd(r.sales)}</span><span className="ov-n"><Chg now={r.sales} was={r.was} /></span></div>)}
          </div>
        ))}
      </div>
      <p className="ov-note">By shipping address.{Math.abs(data.other) >= 1 && ` Everywhere else, and orders without an address, bring another ${usd(data.other)}.`}</p>
    </Panel>
  );
}

// ------------------------------------------------------------------ when

export function TimesPanel({ data }: { data: Times }) {
  const [view, setView] = useState<"orders" | "sales">("orders"), f = (v: number) => <b>{view === "sales" ? usd(v) : v >= 10 ? int(v) : v.toFixed(1)}</b>;
  const draw = (names: string[], rows: { orders: number; sales: number }[]) => { const v = rows.map((r) => r[view]); return <Bars names={names} values={v} total={Math.max(...v)} f={f} />; };
  return (
    <Panel fill title="Best days and hours" infoText="Averages over the whole days in the dates at the top (today is left out until it is over)."
      right={<Seg label="Count" value={view} onChange={setView} options={[["orders", "Orders"], ["sales", "Sales"]]} />}>
      <Say text={data.say} />
      {data.weekday && <><div className="ov-mh">An average day, in {view}</div>{draw(WEEKDAYS, data.weekday)}</>}
      <div className="ov-mh">Time of day, New York time</div>{data.weekday ? draw(BLOCKS, data.blocks) : draw(PAIRS, data.pairs)}
      {(data.note || !data.weekday) && <p className="ov-note">{data.note ?? "Pick 7 or more days at the top to compare the days of the week."}</p>}
    </Panel>
  );
}
