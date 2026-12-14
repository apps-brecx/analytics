// Day-by-day numbers for the charts on the Summary page. Each series uses the same rules as the matching total
// in computeTotals, so the days of a chart add up to its number tile (rates are worked out per day).
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { dailySpend, dailyStore } from "./metrics";
import { HUMAN, dayOf } from "./site/common";
import { eachDay, utcBounds, type Range } from "./tz";

const n = (v: unknown) => (v == null ? 0 : Number(v));
const div = (a: number, b: number) => (b ? a / b : 0);

export type Daily = { days: string[]; series: Record<string, number[]> };

export async function dailyHome(r: Range, channels: string[]): Promise<Daily> {
  const b = utcBounds(r);
  const [store, spend, plat, web] = await Promise.all([
    dailyStore(r, channels),
    dailySpend(r),
    prisma.$queryRaw<{ day: string; platform: string; spend: unknown }[]>`
      SELECT to_char(date, 'YYYY-MM-DD') AS day, platform, SUM(spend) spend
        FROM "AdStatDaily" WHERE date >= ${new Date(r.from)} AND date <= ${new Date(r.to)} GROUP BY 1, 2`,
    prisma.$queryRaw<{ day: string; visitors: number; sessions: number; bought: number }[]>`
      SELECT ${dayOf(Prisma.sql`s."startedAt"`)} AS day, COUNT(DISTINCT s."visitorId")::int visitors, COUNT(*)::int sessions,
             COUNT(*) FILTER (WHERE s."orderId" IS NOT NULL)::int bought
        FROM "WebSession" s WHERE ${HUMAN} AND s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} GROUP BY 1`,
  ]);
  const days = eachDay(r.from, r.to);
  const sp = new Map(spend.map((x) => [x.day, x.spend]));
  const pl = new Map(plat.map((x) => [`${x.day}|${x.platform}`, n(x.spend)]));
  const wb = new Map(web.map((x) => [x.day, x]));
  const st = new Map(store.map((x) => [x.day, x]));
  const series: Record<string, number[]> = {};
  const put = (k: string, f: (d: string) => number) => { series[k] = days.map(f); };
  const s = (d: string) => st.get(d) ?? { orders: 0, netSales: 0, totalSales: 0, shippingCharged: 0, cogs: 0, shippingCost: 0, paymentFees: 0, channelFees: 0, newCustomers: 0, paidOrders: 0 };
  const gross = (d: string) => s(d).netSales + s(d).shippingCharged - s(d).cogs;
  put("netSales", (d) => s(d).netSales);
  put("totalSales", (d) => s(d).totalSales);
  put("orders", (d) => s(d).orders);
  put("aov", (d) => div(s(d).netSales, s(d).paidOrders));
  put("newCustomers", (d) => s(d).newCustomers);
  put("cogs", (d) => s(d).cogs);
  put("grossProfit", gross);
  put("shippingCost", (d) => s(d).shippingCost);
  put("paymentFees", (d) => s(d).paymentFees);
  put("adSpend", (d) => sp.get(d) ?? 0);
  put("contribution", (d) => gross(d) - s(d).shippingCost - s(d).paymentFees - s(d).channelFees - (sp.get(d) ?? 0));
  put("channelFees", (d) => s(d).channelFees);
  put("mer", (d) => div(s(d).netSales, sp.get(d) ?? 0));
  for (const p of ["meta", "google", "tiktok"]) put(`${p}Spend`, (d) => pl.get(`${d}|${p}`) ?? 0);
  put("visitors", (d) => wb.get(d)?.visitors ?? 0);
  put("sessions", (d) => wb.get(d)?.sessions ?? 0);
  put("sessionCvr", (d) => div(wb.get(d)?.bought ?? 0, wb.get(d)?.sessions ?? 0));
  return { days, series };
}
