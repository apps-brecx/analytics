// A compact, aggregated picture of the store for a date range: what the
// analyst sees when answering a question. No personal data.
import { prisma } from "./db";
import { attributedByChannel, computeTotals } from "./metrics";
import { funnel, landingPages, searches, friction } from "./funnel";
import { productTable } from "./products";
import { customerSummary } from "./customers";
import { FUNNEL } from "./events";
import type { Filters } from "./filters";

const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).filter(([, v]) => Number.isFinite(v) && v !== 0).map(([k, v]) => [k, Math.round(v * 100) / 100]));

export async function snapshot(f: Filters) {
  const [cur, prev, attr, fAll, fDev, fCh, products, landing, search, fric, cust, anomalies] = await Promise.all([
    computeTotals(f.range, f.channels), f.compareRange ? computeTotals(f.compareRange, f.channels) : Promise.resolve(null),
    attributedByChannel(f.range, f.channels, f.model, f.window), funnel(f.range), funnel(f.range, "device"), funnel(f.range, "channel"),
    productTable(f.range, f.channels), landingPages(f.range), searches(f.range), friction(f.range), customerSummary(f.range, f.channels),
    prisma.anomaly.findMany({ where: { period: { gte: f.range.from, lte: f.range.to } }, orderBy: { zScore: "asc" }, take: 20 }),
  ]);
  const steps = (r: { key: string; steps: number[] }) => ({ segment: r.key, ...Object.fromEntries(FUNNEL.map((s, i) => [s.label, r.steps[i]])) });
  return {
    range: f.range, compareRange: f.compareRange, salesChannelsIncluded: f.channels, attributionModel: f.model, attributionWindowDays: f.window,
    totals: round(cur), previousTotals: prev ? round(prev) : null,
    creditedByMarketingChannel: attr.map((a) => ({ channel: a.channel, revenue: Number(a.revenue), orders: Number(a.orders), newCustomerOrders: Number(a.newOrders ?? 0) })),
    funnelSessions: { all: fAll.map(steps), byDevice: fDev.map(steps), byChannel: fCh.map(steps) },
    products: products.slice(0, 25).map((p) => ({ title: p.title, orders: p.orders, units: p.units, revenue: p.revenue, cogs: p.cogs, views: p.views, addToCart: p.atc, repeatBuyers: p.repeatCustomers, buyers: p.customers })),
    landingPages: landing.slice(0, 15), searches: search.slice(0, 15), friction: fric.slice(0, 10), customers: cust,
    anomalies: anomalies.map((a) => ({ day: a.period, metric: a.metric, segment: a.segment, actual: a.actual, expected: a.expected, z: a.zScore, explanation: a.explanation })),
  };
}
