import { PageTitle } from "@/components/PageTitle";
import { redirect } from "next/navigation";
import { CHANNEL_TABS, PageTabs } from "@/components/ui/PageTabs";
import { DataTable, TableNote } from "@/components/ui/DataTable";
import Link from "next/link";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { Shell } from "@/components/Shell";
import { getFilters, qs } from "@/lib/filters";
import { claimCell, connectionStates, modelComparison, pendingModels, platformClaims, surveyComparison, type ClaimCell } from "@/lib/attribution-report";
import { ALL_MODELS, MODEL_HELP, MODEL_LABELS, OVERLAPPING_MODELS, modelTitle } from "@/lib/attribution";
import { Tip } from "@/components/ui/Tip";
import { surveyChannel } from "@/lib/survey";
import { fmt } from "@/lib/format";
import { InfoTip } from "@/components/ui/InfoTip";
import { fmtRange } from "@/lib/days";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function Attribution({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  // The channel table and its campaigns, ad sets and ads live on the Channels tab: old links to them go there.
  if (searchParams.channel || searchParams.level) redirect(`/marketing${qs(f, { channel: one(searchParams.channel), level: one(searchParams.level) })}`);
  const [grid, survey, claims, pending] = await Promise.all([
    modelComparison(f.range, f.channels, f.window), surveyComparison(f.range, f.channels, f.window), platformClaims(f.range), pendingModels(f.range, f.channels, f.window),
  ]);
  const PENDING = <span className="muted text-xs" title="This model has not been worked out for all orders in these dates yet. It fills in after the next hourly attribution run.">pending</span>;
  // Model grid rows: every channel with credit, plus any channel a platform claims sales for.
  const gridRows = [...new Set([...Object.keys(grid), ...Object.keys(claims)])].map((ch) => ({ ch, by: grid[ch] ?? {} })).sort((a, b) => (b.by.house ?? 0) - (a.by.house ?? 0));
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

  return (
    <Shell path="/attribution" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <PageTitle>Channels &amp; attribution</PageTitle>
        <span className="muted text-sm">{modelTitle(f.model)} · {f.window}-day click window · {fmtRange(f.range)}</span>
      </div>

      <PageTabs f={f} active="/attribution" tabs={CHANNEL_TABS} label="Channels and attribution" />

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
