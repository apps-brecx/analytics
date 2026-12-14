import { Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { getFilters } from "@/lib/filters";
import { prisma } from "@/lib/db";
import { aiEnabled, type DigestT } from "@/lib/ai";
import { findLeaks, friction, funnel, landingPages, productFunnel, searches } from "@/lib/funnel";
import { addDayKey, todayKey } from "@/lib/tz";
import { channelLabel } from "@/lib/channels";
import { fmt } from "@/lib/format";
import { ask, runNow, setAnomalyStatus } from "../actions/insights";
import { InfoTip } from "@/components/ui/InfoTip";
import { cached } from "@/lib/timed";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;

const SEV: Record<string, string> = { high: "var(--bad-text)", medium: "var(--warn-text)", low: "var(--text-secondary)" };
const RATE_METRICS = new Set(["aov"]);
function show(metric: string, v: number) {
  if (metric.startsWith("funnel.") || metric.endsWith(".ctr")) return fmt(v, "pct");
  if (metric === "orders" || metric === "newCustomers") return fmt(v, "int");
  if (RATE_METRICS.has(metric) || metric.endsWith(".cpa") || metric.endsWith(".spend") || metric === "netSales") return fmt(v, "money");
  return v.toFixed(2);
}

export default async function Insights({ searchParams }: { searchParams: SP }) {
  const f = await getFilters(searchParams);
  const week = { from: addDayKey(todayKey(), -7), to: addDayKey(todayKey(), -1) };
  // The leak finder reads the last 7 finished days of website events, which hardly change once the day is over:
  // kept for 10 minutes so opening Insights again doesn't re-read every stored event.
  const lastWeek = cached(`insights-week:${week.from}:${week.to}`, 10 * 60_000, () =>
    Promise.all([funnel(week), funnel(week, "device"), productFunnel(week), searches(week), friction(week), landingPages(week)]));
  const [digestRow, anomalies, qas, [[all], seg, products, search, fric, landing]] = await Promise.all([
    prisma.insight.findFirst({ where: { kind: "daily_digest" }, orderBy: { createdAt: "desc" } }),
    prisma.anomaly.findMany({ where: { status: "open", period: { gte: addDayKey(todayKey(), -14) } }, orderBy: [{ period: "desc" }, { zScore: "asc" }], take: 40 }),
    prisma.insight.findMany({ where: { kind: "qa" }, orderBy: { createdAt: "desc" }, take: 8 }),
    lastWeek,
  ]);
  const overallHop = [[0, 2], [2, 3], [3, 5], [5, 9]].map(([a, b]) => (all?.steps[a] ? all.steps[b] / all.steps[a] : 0));
  const leaks = all ? findLeaks({ all, seg, by: "device", products, search, fric, landing, overallHop }) : [];
  const digest = digestRow?.data as (DigestT & { day: string }) | undefined;
  const on = await aiEnabled();
  const sp = JSON.stringify(Object.fromEntries(Object.entries(searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));

  return (
    <Shell path="/insights" sp={searchParams}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page">Alerts</h1>
        <form action={runNow}><SubmitButton label="Re-check yesterday now" pending="Checking…" /></form>
      </div>

      <section className="card p-4">
        <h2 className="section">Questions</h2>
        <form action={ask} className="flex gap-2">
          <input type="hidden" name="sp" value={sp} />
          <input name="q" required maxLength={500} placeholder="Why did mobile conversion drop this week? Which ads should I cut?" className="input min-w-0 flex-1" />
          <SubmitButton label="Ask" pending="Thinking…" />
        </form>
        <p className="muted mt-1 text-xs">Answers use the dates and sales channels picked above ({f.range.from} to {f.range.to}). Only totals are sent to the AI, never customer details.{on ? " For a back-and-forth that can look up any number, use the Ask button at the bottom right." : " Not switched on yet: use the Ask button at the bottom right and paste a Claude API key."}</p>
        {qas.length > 0 && (
          <ul className="mt-3 space-y-3">
            {qas.map((q) => (
              <li key={q.id} className="border-t border-[var(--border)] pt-3 text-sm">
                <div className="font-medium">{q.title}</div>
                <div className="mt-1 whitespace-pre-wrap">{q.body}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-4">
        <h2 className="section">Daily summary{digest?.day ? `, ${digest.day}` : ""}</h2>
        {digest ? (
          <>
            <p className="font-medium">{digest.headline}</p>
            <p className="mt-1 text-sm">{digest.summary}</p>
            <div className="-mx-4 mt-3 overflow-x-auto border-t border-[var(--border)]">
              <table className="data min-w-[900px]">
                <thead><tr><th>Priority</th><th>Finding</th><th>Why</th><th>Suggested action</th><th className="num">Weekly impact</th></tr></thead>
                <tbody>
                  {digest.items.map((it, i) => (
                    <tr key={i}>
                      <td className="whitespace-nowrap font-semibold" style={{ color: it.good ? "var(--good-text)" : SEV[it.severity] }}>{it.good ? "Good news" : it.severity[0].toUpperCase() + it.severity.slice(1)}</td>
                      <td className="font-medium">{it.title}<div className="muted font-normal">{it.what}</div></td>
                      <td>{it.why}</td>
                      <td>{it.action}</td>
                      <td className="num">{it.impactUsdPerWeek != null ? fmt(it.impactUsdPerWeek, "money") : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="muted text-sm">{on ? "The first digest is written tonight at 5 AM, or press Re-check above." : "The written digest needs a Claude API key: use the Ask button at the bottom right to add one. The unusual moves and leaks below work without it."}</p>
        )}
      </section>

      <section className="card overflow-x-auto p-4">
        <h2 className="section">Alerts, last 14 days</h2>
        <table className="data">
          <thead><tr><th>Date</th><th>Metric</th><th>Segment</th><th className="num">Actual</th><th className="num">Expected<InfoTip label="Expected" text="The middle value (median) of the same number over the 28 days before." /></th><th className="num">Deviation<InfoTip label="Deviation" text="How unusual the day was: the gap between actual and expected, measured in typical day-to-day swings over those 28 days (σ). The swing is never taken as less than 5% of the expected value, so tiny moves on a flat number don't raise alerts." /></th><th>Likely cause</th><th /></tr></thead>
          <tbody>
            {anomalies.map((a) => {
              const ev = (a.evidence ?? {}) as { label?: string; good?: boolean };
              const segm = a.segment as Record<string, string> | null;
              return (
                <tr key={a.id}>
                  <td>{a.period}</td>
                  <td style={{ color: ev.good ? "var(--good-text)" : "var(--bad-text)" }}>{ev.label ?? a.metric} {a.direction === "up" ? "▲" : "▼"}</td>
                  <td>{segm ? Object.entries(segm).map(([k, v]) => (k === "channel" ? channelLabel(v) : k === "platform" ? v[0].toUpperCase() + v.slice(1) : v)).join(", ") : "Whole store"}</td>
                  <td className="num">{show(a.metric, a.actual)}</td>
                  <td className="num">{show(a.metric, a.expected)}</td>
                  <td className="num">{Math.abs(a.zScore).toFixed(1)}σ</td>
                  <td className="max-w-[24rem] text-xs">{a.explanation ?? <span className="muted">–</span>}</td>
                  <td>
                    <form action={setAnomalyStatus} className="flex gap-1">
                      <input type="hidden" name="id" value={a.id} />
                      <button name="status" value="dismissed" className="link text-xs">Dismiss</button>
                    </form>
                  </td>
                </tr>
              );
            })}
            {!anomalies.length && <tr><td colSpan={8} className="muted">Nothing unusual in the last 14 days. Checked every night against the previous 28 days.</td></tr>}
          </tbody>
        </table>
        <p className="muted mt-2 text-xs">Deviation is in standard deviations: 2.5σ or more happens by chance on fewer than 1 day in 80.</p>
      </section>

      <section className="card p-4">
        <h2 className="section">Funnel leaks, last 7 days</h2>
        {leaks.length ? <ul className="list-disc space-y-1 pl-5 text-sm">{leaks.map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="muted text-sm">No big leaks found in the last 7 days.</p>}
      </section>
    </Shell>
  );
}
