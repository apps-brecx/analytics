import { CellBar, DataTable, TableNote } from "@/components/ui/DataTable";
import { TableTools } from "@/components/ui/TableTools";
import Link from "next/link";
import { ModelPick } from "@/components/ui/ModelPick";
import { ServerColumns } from "@/components/charts/ServerColumns";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { Stat } from "@/components/Stat";
import { Delta, vs, type Good } from "@/components/Card";
import { getFilters, qs } from "@/lib/filters";
import { attributionTable, channelPlatform, claimCell, PARTIAL_CLAIM, connectionStates, modelComparison, pendingModels, platformClaims, surveyComparison, timeToConvert, LEVELS, type ClaimCell, type Level, type AttrRow, type PlatformClaim } from "@/lib/attribution-report";
import { ALL_MODELS, MODEL_HELP, MODEL_LABELS, OVERLAPPING_MODELS, modelTitle } from "@/lib/attribution";
import { Tip } from "@/components/ui/Tip";
import { channelLabel } from "@/lib/channels";
import { surveyChannel } from "@/lib/survey";
import { fmt, fmtCredit } from "@/lib/format";
import { InfoTip } from "@/components/ui/InfoTip";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

const LEVEL_LABEL: Record<Level, string> = { channel: "Channels", campaign: "Campaigns", adset: "Ad sets", ad: "Ads" };

export default async function Attribution({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const channel = one(searchParams.channel);
  const platform = channel ? channelPlatform(channel) : null;
  const level: Level = platform && LEVELS.includes(one(searchParams.level) as Level) ? (one(searchParams.level) as Level) : "channel";
  const [rows, prevRows, grid, ttc, survey, claims] = await Promise.all([
    attributionTable({ range: f.range, channels: f.channels, model: f.model, window: f.window, level, channel }),
    f.compareRange ? attributionTable({ range: f.compareRange, channels: f.channels, model: f.model, window: f.window, level, channel }) : Promise.resolve(null),
    level === "channel" ? modelComparison(f.range, f.channels, f.window) : Promise.resolve(null),
    level === "channel" ? timeToConvert(f.range, f.channels) : Promise.resolve([]),
    level === "channel" ? surveyComparison(f.range, f.channels, f.window) : Promise.resolve(null),
    level === "channel" ? platformClaims(f.range) : Promise.resolve({} as Record<string, PlatformClaim>),
  ]);
  const pending = level === "channel" ? await pendingModels(f.range, f.channels, f.window) : [];
  const PENDING = <span className="muted text-xs" title="This model has not been worked out for all orders in these dates yet. It fills in after the next hourly attribution run.">pending</span>;
  // Model grid rows: every channel with credit, plus any channel a platform claims sales for.
  const gridRows = grid ? [...new Set([...Object.keys(grid), ...Object.keys(claims)])].map((ch) => ({ ch, by: grid[ch] ?? {} })).sort((a, b) => (b.by.house ?? 0) - (a.by.house ?? 0)) : [];
  const conn = await connectionStates(gridRows.map((r) => r.ch).filter((ch) => !(ch in claims)));
  // Our model only differs from Data-driven once survey answers or a lift test exist. Say so when they match,
  // so two identical columns don't look like a bug.
  const sameAsMarkov = gridRows.length > 0 && !pending.includes("house") && !pending.includes("markov") && gridRows.every((r) => Math.abs((r.by.house ?? 0) - (r.by.markov ?? 0)) < 1);
  const claimTotal = Object.values(claims).reduce((s, c) => s + c.value, 0);
  const answered = survey ? survey.answers.reduce((s, a) => s + a.n, 0) : 0;
  const sv = new Map<string, { said: number; answers: string[]; last: number; house: number }>();
  const svGet = (c: string) => { if (!sv.has(c)) sv.set(c, { said: 0, answers: [], last: 0, house: 0 }); return sv.get(c)!; };
  for (const a of survey?.answers ?? []) { const r = svGet(surveyChannel(a.answer) ?? "other"); r.said += a.n; r.answers.push(a.answer); }
  for (const c of survey?.credits ?? []) { const r = svGet(c.channel); if (c.model === "house") r.house += c.w; else r.last += c.w; }
  const total = (list: typeof rows) => list.reduce((s, r) => ({ spend: s.spend + r.spend, revenue: s.revenue + r.revenue, orders: s.orders + r.orders, newOrders: s.newOrders + r.newOrders, profit: s.profit + r.profit, platValue: s.platValue + r.platValue }), { spend: 0, revenue: 0, orders: 0, newOrders: 0, profit: 0, platValue: 0 });
  const tot = total(rows);
  const was = prevRows ? total(prevRows) : null; // the same totals for the comparison dates
  // "Platforms claim" adds up the ad platforms' own numbers and sets them against what we credit to
  // the SAME channels (not every channel's sales, which made Meta + Google look like they under-claim).
  // Klaviyo's email number is left out: it covers only Klaviyo-sent emails (see PARTIAL_CLAIM).
  const adClaim = (list: typeof rows) => {
    const r = list.filter((x) => x.platValue && !PARTIAL_CLAIM[x.channel]);
    return { value: r.reduce((s, x) => s + x.platValue, 0), credited: r.reduce((s, x) => s + x.revenue, 0), names: r.map((x) => channelLabel(x.channel)) };
  };
  const claim = adClaim(rows), wasClaim = prevRows ? adClaim(prevRows) : null;
  const link = (over: Record<string, string | null>) => `/attribution${qs(f, { channel, level: level === "channel" ? null : level, ...over })}`;

  return (
    <Shell path="/attribution" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Attribution</h1>
        <span className="muted text-sm">{modelTitle(f.model)} · {f.window}-day click window · {fmtRange(f.range)}</span>
      </div>

      <nav className="flex flex-wrap items-center gap-2 text-sm" aria-label="Level">
        <span className="seg">
        <Link href={link({ channel: null, level: null })} className={level === "channel" ? "on" : ""} aria-current={level === "channel" ? "true" : undefined}>All channels</Link>
        {platform && (["campaign", "adset", "ad"] as Level[]).map((l) => (
          <Link key={l} href={link({ level: l })} className={level === l ? "on" : ""} aria-current={level === l ? "true" : undefined}>{channelLabel(channel!)}: {LEVEL_LABEL[l]}</Link>
        ))}
        </span>
        {!platform && <span className="muted text-xs">Click a paid channel to see its campaigns, ad sets and ads.</span>}
      </nav>

      <section className="kpis grid-cols-2 md:grid-cols-5">
        <Stat label="Spend" v={fmt(tot.spend, "money")} info="attrSpend" vs={vs(tot.spend, was?.spend, "money", { good: "neutral" })} />
        <Stat label="Sales credited" v={fmt(tot.revenue, "money")} info="attrRevenue" vs={vs(tot.revenue, was?.revenue, "money")} />
        <Stat label="Blended ROAS" v={tot.spend ? fmt(tot.revenue / tot.spend, "ratio") : "–"} info="blendedRoas" vs={tot.spend && was?.spend ? vs(tot.revenue / tot.spend, was.revenue / was.spend, "ratio") : undefined} />
        <Stat label="Orders credited" v={fmt(tot.orders, "int")} info="creditedOrders" vs={vs(tot.orders, was?.orders, "int")} />
        <Stat label="Platforms say" v={claim.value ? fmt(claim.value, "money") : "–"} hint={claim.value && claim.credited ? `${fmt(claim.value / claim.credited, "ratio")} our ${fmt(claim.credited, "money")} for ${claim.names.join(" + ")}` : undefined} info="platformsClaim" vs={claim.value ? vs(claim.value, wasClaim?.value, "money", { good: "neutral" }) : undefined} />
      </section>

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="section">{level === "channel" ? "By channel" : `${channelLabel(channel!)} by ${level === "adset" ? "ad set" : level}`}<span className="muted ml-2 font-normal">{fmt(rows.length, "int")}</span></h2><div className="table-tools">{rows.length > 0 && <TableTools table="attr-main" name={level === "channel" ? "Attribution by channel" : `${channelLabel(channel!)} by ${level === "adset" ? "ad set" : level}`} cols={attrCols(level)} off={ATTR_OFF} change={prevRows ? "off" : undefined} />}<ModelPick value={f.model} /></div></div>
        <AttrTable rows={rows} prev={prevRows} level={level} keep={qs(f)} drill={(r) => (level === "channel" && r.platform ? link({ channel: r.channel, level: "campaign" }) : null)} />
        <TableNote>
          {OVERLAPPING_MODELS.includes(f.model)
            ? <><b>{MODEL_LABELS[f.model]}</b> gives the whole order to every channel the customer clicked, like the ad platforms do, so one order can count for several channels and the totals are more than real sales. Pick another model for numbers that add up to real sales. </>
            : <>Credited sales are split so every order counts once: the columns add up to real net sales. </>}
          &quot;Platform says&quot; is what Meta, Google or TikTok say they drove; Over-claim = their claim ÷ what we credit them. Email shows Klaviyo&apos;s number, which only counts Klaviyo emails (most email sales come from Shopify Email, which reports nothing), so it gets no over-claim.
          Profit after ads = credited sales minus product cost, shipping, fees and the spend.
        </TableNote>
      </section>

      {gridRows.length > 0 && (
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-2">Same sales, every model<InfoTip term="modelColumns" /></h2>
          <DataTable className="wide tall-heads">
            <thead>
              <tr>
                <th>Channel</th>
                <th className="num" style={CLAIM_COL} >Platform says<InfoTip term="platformClaim" /></th>
                {ALL_MODELS.map((m) => <th key={m} className="num" style={OVERLAPPING_MODELS.includes(m) ? OVERLAP_COL : undefined}><Tip text={<><b>{MODEL_LABELS[m]}</b>{MODEL_HELP[m]}</>}><span className={m === f.model ? "font-semibold text-[var(--text-primary)]" : ""}>{MODEL_LABELS[m]}</span></Tip></th>)}
              </tr>
            </thead>
            <tbody>
              {gridRows.map(({ ch, by }) => {
                const vals = ALL_MODELS.map((m) => by[m] ?? 0);
                const split = vals.filter((_, i) => !OVERLAPPING_MODELS.includes(ALL_MODELS[i]) && !pending.includes(ALL_MODELS[i])), max = Math.max(...split), min = Math.min(...split);
                return (
                  <tr key={ch}>
                    <td><ChannelLink channel={ch} keep={qs(f)} /></td>
                    <td className="num" style={CLAIM_COL}><Claim cell={claimCell(ch, claims, conn)} /></td>
                    {ALL_MODELS.map((m, i) => (
                      OVERLAPPING_MODELS.includes(m)
                        ? <td key={m} className="num" style={OVERLAP_COL}>{pending.includes(m) ? PENDING : fmt(vals[i], "money")}</td>
                        : <td key={m} className={`num ${vals[i] === max && max !== min ? "font-semibold" : ""}`}>{pending.includes(m) ? PENDING : fmt(vals[i], "money")}</td>
                    ))}
                  </tr>
                );
              })}
              <tr>
                <td className="font-medium">Total</td>
                <td className="num font-medium" style={CLAIM_COL} title="Sum of the platforms that reported for these dates">{Object.keys(claims).length ? fmt(claimTotal, "money") : "–"}</td>
                {ALL_MODELS.map((m) => <td key={m} className="num font-medium" style={OVERLAPPING_MODELS.includes(m) ? OVERLAP_COL : undefined}>{pending.includes(m) ? PENDING : fmt(gridRows.reduce((s, r) => s + (r.by[m] ?? 0), 0), "money")}</td>)}
              </tr>
            </tbody>
          </DataTable>
          <TableNote>
            Platform says = the sales each platform says it drove on these dates, by its own count (Meta, Google Ads and TikTok include people who only saw an ad; Klaviyo counts opens).
            Platforms don&apos;t know about each other, so one order can be claimed more than once and their total can be higher than real sales. Their numbers cover every sales channel. Our model columns each add up to real net sales, except Triple Attribution (last column), which counts the way the platforms do.
            &quot;–&quot; = no platform reports on that channel.
            {sameAsMarkov && <><b>Our model</b> and <b>Data-driven</b> show the same numbers for now: our model only adjusts Data-driven with post-purchase survey answers and lift tests, and there are none yet. </>}
            Bold = the model that gives this channel the most credit. A channel that only looks good under first click starts journeys; one that only looks good under last click closes them.
          </TableNote>
        </section>
      )}

      {answered > 0 && (
        <section className="card overflow-x-auto p-4">
          <h2 className="section mb-1">What customers say vs what clicks show<InfoTip label="What customers say vs what clicks show" text="For orders with a post-purchase survey answer: the share of answers naming each channel, next to the share of the same orders that Last click and our model credit to it." /></h2>
          <p className="muted mb-2 text-xs">{fmt(answered, "int")} survey answers ({survey!.webOrders ? fmt(answered / survey!.webOrders, "pct") : "–"} of online orders). Same orders in every column.</p>
          <DataTable>
            <thead><tr><th>Channel</th><th>Answers</th><th className="num">Customers say</th><th className="num">Last click</th><th className="num">Our model</th><th>Read</th></tr></thead>
            <tbody>
              {[...sv.entries()].sort((a, b) => b[1].said - a[1].said).map(([c, r]) => {
                const said = r.said / answered, last = r.last / answered, house = r.house / answered;
                const read = said > last * 1.5 && said > 0.03 ? "Clicks under-count it (views, word of mouth)" : last > said * 1.5 && last > 0.03 ? "Gets click credit people don't remember" : "";
                return (
                  <tr key={c}>
                    <td>{c === "other" ? "Other" : <ChannelLink channel={c} keep={qs(f)} />}</td>
                    <td className="muted max-w-[16rem] truncate text-xs">{r.answers.join(", ")}</td>
                    <td className="num">{fmt(said, "pct")}</td>
                    <td className="num">{fmt(last, "pct")}</td>
                    <td className="num">{fmt(house, "pct")}</td>
                    <td className="text-xs">{read}</td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </section>
      )}

      {ttc.length > 0 && (
        <section className="card p-4">
          <h2 className="section mb-2">Time from first visit to purchase<InfoTip term="timeToConvert" /></h2>
          <ServerColumns ariaLabel="Time from first visit to purchase" height={180} format="int" items={ttc.map((t) => ({ key: t.bucket, label: t.bucket.slice(2), value: Number(t.orders), tip: [`${fmt(Number(t.orders), "int")} orders · ${fmt(Number(t.orders) / Math.max(1, ttc.reduce((a, x) => a + Number(x.orders), 0)), "pct")}`] }))} />
          <p className="muted mt-1 text-xs">Only orders our pixel saw. Long gaps mean a longer click window gives a fairer picture.</p>
        </section>
      )}

      <section className="card p-4 text-sm">
        <h2 className="section mb-2">How our model works</h2>
        {sameAsMarkov && <p className="muted mb-2 text-xs">Right now there are no survey answers and no lift test, so steps 2 and 3 change nothing and our model gives the same numbers as Data-driven.</p>}
        <ol className="list-decimal space-y-1 pl-5">
          <li>Starts from the data-driven (Markov) model: a channel earns credit by how much buying drops when it is removed from real customer paths.</li>
          <li>Corrects with the post-purchase survey (&quot;How did you hear about us?&quot;), which catches views and word of mouth that clicks miss. The correction is capped at half to double and grows in trust up to 400 answers.</li>
          <li>Applies the incrementality factor from lift tests when one is set in Settings.</li>
          <li>Rescales so each order still counts exactly once.</li>
        </ol>
      </section>
    </Shell>
  );
}

const OVERLAP_COL = { borderLeft: "1px solid var(--border)" } as const;
const CLAIM_COL = { borderRight: "1px solid var(--border)", background: "color-mix(in srgb, var(--text-secondary) 6%, var(--surface-1))" } as const;

/** One "Platform reports" cell: the platform's own number, or why there is none. */
function Claim({ cell }: { cell: ClaimCell }) {
  if (cell.kind === "none") return <span className="muted" title="No platform reports sales for this channel">–</span>;
  if (cell.kind === "missing") {
    const text = cell.state === "connected" ? "No data for these dates" : cell.state === "problem" ? "Connection problem" : "Not connected";
    const why = cell.state === "connected" ? `${cell.platform} is connected but has sent nothing for these dates yet` : cell.state === "problem" ? `${cell.platform} needs attention on the Connections page` : `${cell.platform} is not connected yet, so there is no number to compare`;
    return <Link href="/connections" className="muted text-xs underline" title={why}>{text}</Link>;
  }
  const view = cell.viewValue ? `, of which ${fmt(cell.viewValue, "money")} from people who saw an ad without clicking` : "";
  const partial = cell.loadedFrom ? ` Only days from ${cell.loadedFrom} are loaded so far (the rest of ${cell.platform}'s history is still loading), so this covers part of the range.` : "";
  return (
    <span title={`${cell.platform} reports ${fmt(cell.value, "money")} from ${fmt(cell.purchases, "int")} purchases${view}.${partial}${cell.partial ? ` ${cell.partial}` : ""}`}>
      {fmt(cell.value, "money")}
      <span className="muted block text-xs font-normal">{fmt(cell.purchases, "int")} purchases{cell.partial ? ` · ${cell.platform} only` : ""}</span>
      {cell.loadedFrom && <span className="block text-xs font-normal" style={{ color: "var(--warn-text)" }}>only from {cell.loadedFrom}</span>}
    </span>
  );
}

const attrCols = (level: Level) => [level === "channel" ? "Channel" : "Name", "Spend", "Orders", "New customers", "Sales", "ROAS", "New-customer ROAS", "Cost per order", "Cost per new customer", "Profit after ads", "Platform says", "Over-claim", "CTR"];
/** Turned on from the table's Columns button. */
const ATTR_OFF = ["New-customer ROAS", "Cost per new customer", "Over-claim", "CTR"];

function AttrTable({ rows, prev, level, drill, keep }: { rows: AttrRow[]; prev: AttrRow[] | null; level: Level; drill: (r: AttrRow) => string | null; keep: string }) {
  if (!rows.length) return <p className="muted text-sm">Nothing yet for these dates. Attribution runs nightly once orders, pixel and ad data exist.</p>;
  const max = Math.max(...rows.map((r) => r.revenue)), was = new Map((prev ?? []).map((r) => [r.key, r]));
  const sum = (k: "spend" | "orders" | "newOrders" | "revenue" | "newRevenue" | "profit" | "platValue" | "clicks" | "impressions") => rows.reduce((s, r) => s + r[k], 0);
  const t = { spend: sum("spend"), orders: sum("orders"), newOrders: sum("newOrders"), revenue: sum("revenue"), newRevenue: sum("newRevenue"), profit: sum("profit"), platValue: sum("platValue"), clicks: sum("clicks"), impressions: sum("impressions") };
  // Shown by the table's "Show change" button.
  const Chg = ({ v, p, good }: { v: number; p: number | undefined; good?: Good }) => (p ? <span className="cell-chg"><Delta value={v} prev={p} good={good} /></span> : null);
  return (
    <DataTable className="wide" id="attr-main">
      <thead>
        <tr>
          <th>{level === "channel" ? "Channel" : "Name"}</th>
          <th className="num">Spend<InfoTip term="spend" /></th><th className="num">Orders<InfoTip term="creditedOrders" /></th><th className="num">New customers<InfoTip term="newOrdersCredited" /></th><th className="num" data-sort-start={rows.every((r, i) => !i || rows[i - 1].revenue >= r.revenue) ? "desc" : undefined}>Sales<InfoTip term="creditedRevenue" /></th>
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
        <td>Total</td><td className="num">{t.spend ? fmt(t.spend, "money") : "–"}</td><td className="num">{fmtCredit(t.orders)}</td><td className="num">{fmtCredit(t.newOrders)}</td><td className="num">{fmt(t.revenue, "money")}</td>
        <td className="num">{t.spend ? fmt(t.revenue / t.spend, "ratio") : "–"}</td><td className="num">{t.spend ? fmt(t.newRevenue / t.spend, "ratio") : "–"}</td><td className="num">{t.spend && t.orders ? fmt(t.spend / t.orders, "money") : "–"}</td><td className="num">{t.spend && t.newOrders ? fmt(t.spend / t.newOrders, "money") : "–"}</td>
        <td className="num">{fmt(t.profit - t.spend, "money")}</td><td className="num" title="Platforms overlap: one order can be claimed by more than one">{t.platValue ? fmt(t.platValue, "money") : "–"}</td><td className="num">–</td><td className="num">{t.impressions ? fmt(t.clicks / t.impressions, "pct") : "–"}</td>
      </tr></tfoot>}
    </DataTable>
  );
}
