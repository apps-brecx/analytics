// "Worth a look": the few things to check first, shared by Home and the Alerts page. Unusual days come from the
// nightly anomaly check (Anomaly table); website leaks from the last 7 finished days of pixel events.
import { prisma } from "./db";
import { findLeaks, friction, funnel, landingPages, productFunnel, searches } from "./funnel";
import { addDayKey, todayKey } from "./tz";
import { channelLabel } from "./channels";
import { fmt } from "./format";
import { cached } from "./timed";

const RATE_METRICS = new Set(["aov"]);
/** An anomaly's value in the metric's own unit. */
export function showAnomalyValue(metric: string, v: number) {
  if (metric.startsWith("funnel.") || metric.endsWith(".ctr")) return fmt(v, "pct");
  if (metric === "orders" || metric === "newCustomers") return fmt(v, "int");
  if (RATE_METRICS.has(metric) || metric.endsWith(".cpa") || metric.endsWith(".spend") || metric === "netSales") return fmt(v, "money");
  return v.toFixed(2);
}

/** "Whole store", or the channel / platform / device the anomaly was found in. */
export function anomalySegment(segment: unknown): string {
  const segm = segment as Record<string, string> | null;
  return segm ? Object.entries(segm).map(([k, v]) => (k === "channel" ? channelLabel(v) : k === "platform" ? v[0].toUpperCase() + v.slice(1) : v)).join(", ") : "Whole store";
}

/** Open anomalies of the last 14 days, newest day first. */
export function openAnomalies(take = 40) {
  return prisma.anomaly.findMany({ where: { status: "open", period: { gte: addDayKey(todayKey(), -14) } }, orderBy: [{ period: "desc" }, { zScore: "asc" }], take });
}

export const alertsSeenKey = (viewer: string) => `alerts_seen:${viewer}`;
/** Home's red number: alerts found since this person last opened Home (the last day, for someone who never has). */
export async function newAlerts(viewer: string | null): Promise<number> {
  const seen = viewer ? await prisma.setting.findUnique({ where: { key: alertsSeenKey(viewer) } }) : null;
  const at = typeof seen?.value === "string" ? new Date(seen.value) : null;
  const since = at && !isNaN(at.getTime()) ? at : new Date(Date.now() - 86_400_000);
  return prisma.anomaly.count({ where: { status: "open", period: { gte: addDayKey(todayKey(), -14) }, detectedAt: { gt: since } } });
}

/**
 * Website leaks over the last 7 finished days. Those days hardly change once over, so the reads are kept for
 * 10 minutes: opening Home or Alerts again doesn't re-read every stored event.
 */
export async function weekLeaks(): Promise<string[]> {
  const week = { from: addDayKey(todayKey(), -7), to: addDayKey(todayKey(), -1) };
  const [[all], seg, products, search, fric, landing] = await cached(`insights-week:${week.from}:${week.to}`, 10 * 60_000, () =>
    Promise.all([funnel(week), funnel(week, "device"), productFunnel(week), searches(week), friction(week), landingPages(week)]));
  if (!all) return [];
  const overallHop = [[0, 2], [2, 3], [3, 5], [5, 9]].map(([a, b]) => (all.steps[a] ? all.steps[b] / all.steps[a] : 0));
  return findLeaks({ all, seg, by: "device", products, search, fric, landing, overallHop });
}

export type WorthItem = { kind: "alert" | "leak"; good: boolean; title: string; detail: string; href: string };

/** Where an anomaly is best looked into. */
function alertHref(metric: string, segment: unknown): string {
  const platform = (segment as Record<string, string> | null)?.platform;
  if (platform) return `/marketing/${platform}`;
  if (metric.startsWith("funnel.")) return "/funnel";
  if (metric === "newCustomers") return "/customers";
  return "/insights";
}

/** Up to `max` items: the biggest unusual days first (at most three), then the website leaks. */
export async function worthALook(max = 5): Promise<WorthItem[]> {
  const [anomalies, leaks] = await Promise.all([openAnomalies(), weekLeaks().catch(() => [] as string[])]);
  const alerts: WorthItem[] = [...anomalies].sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore)).slice(0, 3).map((a) => {
    const ev = (a.evidence ?? {}) as { label?: string; good?: boolean };
    return {
      kind: "alert", good: Boolean(ev.good),
      title: `${ev.label ?? a.metric} ${a.direction === "up" ? "▲" : "▼"} ${showAnomalyValue(a.metric, a.actual)}`,
      detail: `${a.period} · ${anomalySegment(a.segment)} · usually ${showAnomalyValue(a.metric, a.expected)}`,
      href: alertHref(a.metric, a.segment),
    };
  });
  const leakItems: WorthItem[] = leaks.map((l) => ({ kind: "leak", good: false, title: l, detail: "Website, last 7 days", href: "/funnel" }));
  return [...alerts, ...leakItems].slice(0, max);
}
