// The Profit page: from sales to net profit, by month, and by sales channel. Every figure comes from the same
// queries and the same steps as Home (lib/metrics.ts), so the two pages always show the same numbers.
import { channelLabel, MARKETING_CHANNELS } from "./channels";
import { prisma } from "./db";
import { adAgg, dailyExpenses, dailySpend, dailyStore, expenseTotal, profitSteps, storeAgg, storeAggByChannel, type StoreAgg } from "./metrics";
import { addDayKey, addMonths } from "./days";
import { todayKey, type Range } from "./tz";

export type Part = { key: string; label: string; value: number };
export type ProfitReport = StoreAgg & { adSpend: number; expenses: number; ads: Part[]; expenseParts: Part[] } & ReturnType<typeof profitSteps>;

const big = (a: Part, b: Part) => b.value - a.value;
/** An ad platform ("meta") or a hand-listed channel ("manual:affiliate") by its name. */
const spendLabel = (p: string) => {
  const c = p.replace(/^manual:/, "");
  return channelLabel(`${c}_paid` in MARKETING_CHANNELS ? `${c}_paid` : c);
};

export async function profitReport(r: Range, channels: string[]): Promise<ProfitReport> {
  const [s, ads] = await Promise.all([storeAgg(r, channels), adAgg(r)]);
  const exp = await expenseTotal(r, channels, s);
  const by = new Map<string, number>();
  for (const a of ads) if (a.spend) by.set(spendLabel(a.platform), (by.get(spendLabel(a.platform)) ?? 0) + a.spend);
  const adSpend = ads.reduce((t, a) => t + a.spend, 0);
  return {
    ...s, adSpend, expenses: exp.total, ...profitSteps(s, adSpend, exp.total),
    ads: [...by].map(([label, value]) => ({ key: label, label, value })).sort(big),
    expenseParts: Object.entries(exp.byCategory).filter(([, v]) => v).map(([k, value]) => ({ key: k, label: k[0].toUpperCase() + k.slice(1), value })).sort(big),
  };
}

export type MonthRow = { month: string; from: string; to: string; partial: boolean; orders: number; netSales: number; shippingCharged: number; cogs: number; shippingCost: number; fees: number; adSpend: number; expenses: number } & ReturnType<typeof profitSteps>;

/** Whole months, newest first, ending with the month `until` falls in (this month up to today). Months before the first sale are left out. */
export async function profitByMonth(until: string, channels: string[], count = 12): Promise<MonthRow[]> {
  const today = todayKey(), last = until.slice(0, 7) < today.slice(0, 7) ? until.slice(0, 7) : today.slice(0, 7);
  const end = last === today.slice(0, 7) ? today : addDayKey(`${addMonths(last, 1)}-01`, -1);
  const range: Range = { from: `${addMonths(last, 1 - count)}-01`, to: end };
  const [days, spend] = await Promise.all([dailyStore(range, channels), dailySpend(range)]);
  const exp = await dailyExpenses(range, channels, days);
  const by = new Map<string, Omit<MonthRow, keyof ReturnType<typeof profitSteps>> & { paymentFees: number; channelFees: number }>();
  days.forEach((d, i) => {
    const month = d.day.slice(0, 7);
    const m = by.get(month) ?? { month, from: d.day, to: d.day, partial: month === today.slice(0, 7), orders: 0, netSales: 0, shippingCharged: 0, cogs: 0, shippingCost: 0, fees: 0, paymentFees: 0, channelFees: 0, adSpend: 0, expenses: 0 };
    m.to = d.day;
    for (const k of ["orders", "netSales", "shippingCharged", "cogs", "shippingCost", "paymentFees", "channelFees"] as const) m[k] += d[k];
    m.fees += d.paymentFees + d.channelFees;
    m.adSpend += spend[i].spend; m.expenses += exp[i];
    by.set(month, m);
  });
  const rows = [...by.values()].map(({ paymentFees, channelFees, ...m }) => ({ ...m, ...profitSteps({ ...m, paymentFees, channelFees }, m.adSpend, m.expenses) }));
  const first = rows.findIndex((m) => m.orders > 0 || m.netSales !== 0 || m.adSpend > 0);
  return first < 0 ? [] : rows.slice(first).reverse();
}

export type ChannelProfit = { key: string; name: string } & StoreAgg & { beforeAds: number };

/** Each sales channel before ads and expenses: those are paid for the whole business, not per sales channel. */
export async function profitBySalesChannel(r: Range, channels: string[]): Promise<ChannelProfit[]> {
  const [by, names] = await Promise.all([storeAggByChannel(r, channels), prisma.salesChannel.findMany({ select: { key: true, name: true } })]);
  const name = new Map(names.map((c) => [c.key, c.name]));
  return [...by].map(([key, s]) => ({ key, name: name.get(key) ?? key, ...s, beforeAds: profitSteps(s, 0, 0).cmBeforeAds })).sort((a, b) => b.netSales - a.netSales);
}
