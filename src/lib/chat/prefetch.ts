// The numbers most questions start from, looked up before Claude is asked, so
// it can answer from them straight away instead of spending a round trip (a
// few seconds each) asking for them. They come from the same functions as the
// get_metrics and get_daily_series tools, so they match the dashboard.
import { prisma } from "../db";
import type { Filters } from "../filters";
import { freshness } from "../live/freshness";
import { computeTotals, dailySpend, dailyStore } from "../metrics";
import { dayKey, daysBetween } from "../tz";

const DAILY_MAX_DAYS = 92; // longer ranges stay out (too long to read); the daily tool is there for them
const TTL_MS = 60_000;
const r4 = (v: number) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0);
const roundAll = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r4(v)]));

const memo = new Map<string, { at: number; text: Promise<string> }>();

async function build(f: Filters): Promise<string> {
  const { range, compareRange, channels } = f;
  const daily = daysBetween(range.from, range.to) < DAILY_MAX_DAYS;
  const [cur, prev, store, spend, fresh, firstSession] = await Promise.all([
    computeTotals(range, channels),
    compareRange ? computeTotals(compareRange, channels) : null,
    daily ? dailyStore(range, channels) : null,
    daily ? dailySpend(range) : null,
    freshness(),
    prisma.webSession.aggregate({ _min: { startedAt: true } }),
  ]);
  const out: Record<string, unknown> = {
    range, salesChannels: channels, metrics: roundAll(cur),
    ...(compareRange && prev ? { compareRange, compareMetrics: roundAll(prev) } : {}),
  };
  if (store && spend) {
    // Columns once, then one array per day: about a third of the size of an object per day.
    out.daily = {
      columns: ["day", "orders", "netSales", "totalSales", "cogs", "shippingCost", "paymentFees", "marketplaceFees", "newCustomers", "adSpend"],
      rows: store.map((d, i) => [d.day, d.orders, r4(d.netSales), r4(d.totalSales), r4(d.cogs), r4(d.shippingCost), r4(d.paymentFees), r4(d.channelFees), d.newCustomers, r4(spend[i]?.spend ?? 0)]),
    };
  }
  out.data = {
    pixelTrackingSince: firstSession._min.startedAt ? dayKey(firstSession._min.startedAt) : null,
    sourcesNotUpToDate: fresh.filter((s) => s.state === "late" || s.state === "failed").map((s) => ({ source: s.label, state: s.state, lastUpdated: s.at?.toISOString() ?? null, note: s.note })),
  };
  return `<dashboard_numbers>\n${JSON.stringify(out)}\n</dashboard_numbers>`;
}

/**
 * The block for the question's context, or "" if it can't be had within the
 * time limit (the question then goes ahead without it and Claude looks things
 * up as before). Kept for a minute per set of filters, so follow-up questions
 * on the same page don't add it up again.
 */
export async function prefetchNumbers(f: Filters, timeoutMs = 6000): Promise<string> {
  const key = JSON.stringify([f.range, f.compareRange, [...f.channels].sort()]);
  const now = Date.now();
  for (const [k, v] of memo) if (now - v.at > TTL_MS) memo.delete(k);
  let hit = memo.get(key);
  if (!hit) {
    hit = { at: now, text: build(f) };
    memo.set(key, hit);
    hit.text.catch(() => memo.delete(key));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([hit.text, new Promise<string>((res) => { timer = setTimeout(() => res(""), timeoutMs); })]);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}
