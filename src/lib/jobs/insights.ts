// Daily insights: find what moved yesterday (anomalies with evidence), then ask
// Claude to explain why and what to do. The detection is plain statistics and
// runs without an API key; the explanation step needs ANTHROPIC_API_KEY.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { addDayKey, eachDay, todayKey, utcBounds, STORE_TZ } from "../tz";
import { dailyStore } from "../metrics";
import { contributions, rateZ, robustZ } from "../anomaly";
import { FUNNEL } from "../events";
import { findLeaks, friction, funnel, landingPages, productFunnel, searches } from "../funnel";
import { aiEnabled, explainDay } from "../ai";

const n = (v: unknown) => (v == null ? 0 : Number(v));
const Z = 2.5;

export type Finding = {
  metric: string; label: string; segment: Record<string, string> | null; actual: number; expected: number; z: number;
  direction: "up" | "down"; good: boolean; evidence: Record<string, unknown>;
};

async function webDaily(from: string, to: string, by: "device" | "channel" | null) {
  const b = utcBounds({ from, to });
  const key = by === "device" ? Prisma.sql`COALESCE(device,'unknown')` : by === "channel" ? Prisma.sql`channel` : Prisma.sql`'all'`;
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT to_char(("startedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM-DD') AS day, ${key} AS seg, COUNT(*) s,
           COUNT(*) FILTER (WHERE "maxStep" >= 3) pv, COUNT(*) FILTER (WHERE "maxStep" >= 4) atc,
           COUNT(*) FILTER (WHERE "maxStep" >= 6) co, COUNT(*) FILTER (WHERE "maxStep" >= 10) buy
      FROM "WebSession" WHERE "startedAt" >= ${b.gte} AND "startedAt" < ${b.lt} AND NOT "isBot" GROUP BY 1, 2`;
  return rows.map((r) => ({ day: String(r.day), seg: String(r.seg), s: n(r.s), pv: n(r.pv), atc: n(r.atc), co: n(r.co), buy: n(r.buy) }));
}

async function salesByChannelDaily(from: string, to: string) {
  const b = utcBounds({ from, to });
  const rows = await prisma.$queryRaw<{ day: string; ch: string; net: unknown }[]>`
    SELECT to_char(("processedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, 'YYYY-MM-DD') AS day, "channelName" ch, SUM("netSales") net
      FROM "Order" WHERE NOT test AND "cancelledAt" IS NULL AND "processedAt" >= ${b.gte} AND "processedAt" < ${b.lt} GROUP BY 1, 2`;
  return rows.map((r) => ({ day: r.day, ch: r.ch, net: n(r.net) }));
}

const RATES: { key: "pv" | "atc" | "co" | "buy"; from: "s" | "pv" | "atc" | "co"; label: string }[] = [
  { key: "pv", from: "s", label: "Visit → product view" },
  { key: "atc", from: "pv", label: "Product view → add to cart" },
  { key: "co", from: "atc", label: "Cart → checkout" },
  { key: "buy", from: "co", label: "Checkout → purchase" },
];

export async function detect(day: string) {
  const from = addDayKey(day, -28), prior = addDayKey(day, -1);
  const included = (await prisma.salesChannel.findMany({ where: { included: true } })).map((c) => c.key);
  const findings: Finding[] = [];

  // 1) Store totals (selected sales channels).
  const store = await dailyStore({ from, to: day }, included);
  const today = store[store.length - 1], hist = store.slice(0, -1);
  const byCh = await salesByChannelDaily(from, day);
  const chToday: Record<string, number> = {}, chBase: Record<string, number> = {};
  for (const r of byCh) {
    if (r.day === day) chToday[r.ch] = (chToday[r.ch] ?? 0) + r.net;
    else chBase[r.ch] = (chBase[r.ch] ?? 0) + r.net / hist.length;
  }
  const storeMetrics: [string, string, (d: (typeof store)[number]) => number, boolean][] = [
    ["netSales", "Net sales", (d) => d.netSales, true], ["orders", "Orders", (d) => d.orders, true],
    ["newCustomers", "New customers", (d) => d.newCustomers, true], ["aov", "Average order value", (d) => (d.orders ? d.netSales / d.orders : NaN), true],
  ];
  for (const [metric, label, get, upIsGood] of storeMetrics) {
    const { z, expected } = robustZ(get(today), hist.map(get));
    if (Math.abs(z) < Z || (metric !== "aov" && expected < 3)) continue;
    findings.push({ metric, label, segment: null, actual: get(today), expected, z, direction: z > 0 ? "up" : "down", good: (z > 0) === upIsGood,
      evidence: { bySalesChannel: contributions(chToday, chBase).slice(0, 6), last7: store.slice(-8, -1).map(get) } });
  }

  // 2) Ad spend and efficiency per platform.
  const spendRows = await prisma.adStatDaily.groupBy({ by: ["platform", "date"], where: { date: { gte: new Date(from), lte: new Date(day) } }, _sum: { spend: true, clicks: true, impressions: true, platPurchases: true } });
  for (const p of [...new Set(spendRows.map((r) => r.platform))]) {
    const series = eachDay(from, day).map((d) => spendRows.find((r) => r.platform === p && r.date.toISOString().slice(0, 10) === d)?._sum);
    const last = series[series.length - 1];
    const spend = series.map((s) => n(s?.spend)), cpa = series.map((s) => (n(s?.platPurchases) ? n(s?.spend) / n(s?.platPurchases) : NaN)), ctr = series.map((s) => (n(s?.impressions) ? n(s?.clicks) / n(s?.impressions) : NaN));
    for (const [metric, label, vals, upIsGood] of [["spend", "ad spend", spend, false], ["cpa", "cost per purchase (platform)", cpa, false], ["ctr", "click-through rate", ctr, true]] as const) {
      const { z, expected } = robustZ(vals[vals.length - 1], vals.slice(0, -1));
      if (Math.abs(z) < Z || !last || n(last.spend) < 20) continue;
      findings.push({ metric: `${p}.${metric}`, label: `${p[0].toUpperCase()}${p.slice(1)} ${label}`, segment: { platform: p }, actual: vals[vals.length - 1], expected, z, direction: z > 0 ? "up" : "down", good: (z > 0) === upIsGood, evidence: { last7: vals.slice(-8, -1) } });
    }
  }

  // 3) Funnel step rates, overall and per device / marketing channel (binomial test on volume).
  for (const by of [null, "device", "channel"] as const) {
    const rows = await webDaily(from, day, by);
    for (const seg of [...new Set(rows.map((r) => r.seg))]) {
      const t = rows.find((r) => r.seg === seg && r.day === day);
      const base = rows.filter((r) => r.seg === seg && r.day <= prior);
      if (!t) continue;
      for (const st of RATES) {
        const bk = base.reduce((s, r) => s + r[st.key], 0), bn = base.reduce((s, r) => s + r[st.from], 0);
        if (t[st.from] < 30 || bn < 200) continue;
        const p0 = bk / bn, z = rateZ(t[st.key], t[st.from], p0);
        if (Math.abs(z) < Z + (by ? 0.5 : 0)) continue; // segments are many, so ask for more
        findings.push({ metric: `funnel.${st.key}`, label: st.label, segment: by ? { [by]: seg } : null, actual: t[st.key] / t[st.from], expected: p0, z, direction: z > 0 ? "up" : "down", good: z > 0,
          evidence: { sessionsAtStep: t[st.from], reached: t[st.key], baselineRate: p0, baselineSessions: bn } });
      }
    }
  }
  return findings.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
}

export async function runInsights(opts: { day?: string; ai?: boolean } = {}) {
  const day = opts.day ?? addDayKey(todayKey(), -1);
  const findings = await detect(day);
  await prisma.anomaly.deleteMany({ where: { period: day, status: "open" } });
  if (findings.length) {
    await prisma.anomaly.createMany({ data: findings.map((f) => ({ metric: f.metric, segment: (f.segment ?? undefined) as Prisma.InputJsonValue | undefined, period: day, expected: f.expected, actual: f.actual, zScore: f.z, direction: f.direction, evidence: { label: f.label, good: f.good, ...f.evidence } as Prisma.InputJsonValue })) });
  }
  if (opts.ai === false || !(await aiEnabled())) return { day, anomalies: findings.length, ai: "skipped" };

  // Context for the explanation: yesterday's funnel, top leaks over the last 7 days, friction, searches, products.
  const week = { from: addDayKey(day, -6), to: day };
  const [[all], seg, products, search, fric, landing] = await Promise.all([funnel(week), funnel(week, "device"), productFunnel(week), searches(week), friction(week), landingPages(week)]);
  const overallHop = [[0, 2], [2, 3], [3, 5], [5, 9]].map(([a, b]) => (all?.steps[a] ? all.steps[b] / all.steps[a] : 0));
  const leaks = all ? findLeaks({ all, seg, by: "device", products, search, fric, landing, overallHop }) : [];
  const digest = await explainDay({
    day, findings: findings.slice(0, 15),
    funnel7d: all ? FUNNEL.map((f, i) => ({ step: f.label, sessions: all.steps[i] })) : [],
    leaks7d: leaks, friction7d: fric.slice(0, 8), zeroResultSearches7d: search.filter((s) => s.zero / s.searches > 0.4).slice(0, 8),
    products7d: products.slice(0, 15), landingPages7d: landing.slice(0, 10),
  });
  await prisma.insight.deleteMany({ where: { kind: { in: ["daily_digest", "drop_explanation"] }, data: { path: ["day"], equals: day } } });
  await prisma.insight.create({ data: { kind: "daily_digest", title: digest.headline, body: digest.summary, data: { day, ...digest } as unknown as Prisma.InputJsonValue } });
  for (const it of digest.items) {
    await prisma.insight.create({ data: { kind: "drop_explanation", title: it.title, body: it.why, impact: it.impactUsdPerWeek ?? null, data: { day, ...it } as unknown as Prisma.InputJsonValue } });
    if (it.metric) await prisma.anomaly.updateMany({ where: { period: day, metric: it.metric, explanation: null }, data: { explanation: it.why } });
  }
  return { day, anomalies: findings.length, insights: digest.items.length };
}

/**
 * The nightly run: yesterday, plus any of the last 7 days that got no digest because a night's run was cut
 * short (a crash, a deploy), oldest first. A day that was done is never done again.
 */
export async function runNightlyInsights() {
  const yesterday = addDayKey(todayKey(), -1);
  const days = eachDay(addDayKey(yesterday, -6), yesterday);
  const digests = await prisma.insight.findMany({ where: { kind: "daily_digest", createdAt: { gte: new Date(Date.now() - 10 * 86_400_000) } }, select: { data: true } });
  const done = new Set(digests.map((d) => (d.data as { day?: string } | null)?.day));
  const out = [];
  for (const day of days) if (day === yesterday || !done.has(day)) out.push(await runInsights({ day }));
  return { days: out };
}
