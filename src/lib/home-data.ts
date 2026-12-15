// Day-by-day numbers for the charts on the Summary page. Each series uses the same rules as the matching total
// in computeTotals, so the days of a chart add up to its number tile (rates are worked out per day).
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { dailyExpenses, dailySpend, dailyStore } from "./metrics";
import { HUMAN, dayOf } from "./site/common";
import { eachDay, utcBounds, type Range } from "./tz";

const n = (v: unknown) => (v == null ? 0 : Number(v));
const div = (a: number, b: number) => (b ? a / b : 0);

export type Daily = { days: string[]; series: Record<string, number[]> };

export async function dailyHome(r: Range, channels: string[]): Promise<Daily> {
  const b = utcBounds(r);
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const [store, spend, plat, web, mail, credit] = await Promise.all([
    dailyStore(r, channels),
    dailySpend(r),
    prisma.$queryRaw<{ day: string; platform: string; spend: unknown; value: unknown }[]>`
      SELECT to_char(date, 'YYYY-MM-DD') AS day, platform, SUM(spend) spend, SUM("platValue") value
        FROM "AdStatDaily" WHERE date >= ${new Date(r.from)} AND date <= ${new Date(r.to)} GROUP BY 1, 2`,
    // Same rules as webAgg: a new visitor is one first seen on that day.
    prisma.$queryRaw<{ day: string; visitors: number; newVisitors: number; sessions: number; bought: number; atc: number; checkout: number }[]>`
      SELECT ${dayOf(Prisma.sql`s."startedAt"`)} AS day, COUNT(DISTINCT s."visitorId")::int visitors,
             COUNT(DISTINCT s."visitorId") FILTER (WHERE ${dayOf(Prisma.sql`v."firstSeen"`)} = ${dayOf(Prisma.sql`s."startedAt"`)} AND v."firstSeen" >= ${b.gte})::int "newVisitors",
             COUNT(*)::int sessions, COUNT(*) FILTER (WHERE s."orderId" IS NOT NULL)::int bought,
             COUNT(*) FILTER (WHERE s."maxStep" >= 4)::int atc, COUNT(*) FILTER (WHERE s."maxStep" >= 6)::int checkout
        FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId"
       WHERE ${HUMAN} AND s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} GROUP BY 1`,
    prisma.$queryRaw<{ day: string; channel: string; revenue: unknown }[]>`
      SELECT to_char(date, 'YYYY-MM-DD') AS day, channel, SUM("platRevenue") revenue
        FROM "EmailStatDaily" WHERE date >= ${new Date(r.from)} AND date <= ${new Date(r.to)} GROUP BY 1, 2`,
    // Ad platform revenue by our model: the same rule as the Home tile (House model, 30-day window, order date).
    prisma.$queryRaw<{ day: string; channel: string; revenue: unknown }[]>`
      SELECT ${dayOf(Prisma.sql`o."processedAt"`)} AS day, c.channel, SUM(c.revenue) revenue
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = 'house' AND c.window = 30 AND c.channel IN ('meta_paid', 'google_paid', 'tiktok_paid', 'affiliate')
         AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch}
       GROUP BY 1, 2`,
  ]);
  const days = eachDay(r.from, r.to);
  const sp = new Map(spend.map((x) => [x.day, x.spend]));
  const pl = new Map(plat.map((x) => [`${x.day}|${x.platform}`, n(x.spend)]));
  const pv = new Map(plat.map((x) => [`${x.day}|${x.platform}`, n(x.value)]));
  const cr = new Map(credit.map((x) => [`${x.day}|${x.channel}`, n(x.revenue)]));
  const wb = new Map(web.map((x) => [x.day, x]));
  const st = new Map(store.map((x) => [x.day, x]));
  const ml = new Map(mail.map((x) => [`${x.day}|${x.channel}`, n(x.revenue)]));
  const exp = await dailyExpenses(r, channels, store);
  const ex = new Map(store.map((x, i) => [x.day, exp[i]]));
  const series: Record<string, number[]> = {};
  const put = (k: string, f: (d: string) => number) => { series[k] = days.map(f); };
  const empty = { orders: 0, netSales: 0, totalSales: 0, shippingCharged: 0, grossSales: 0, discounts: 0, returns: 0, units: 0, newRevenue: 0, returningRevenue: 0, cogs: 0, shippingCost: 0, paymentFees: 0, channelFees: 0, newCustomers: 0, returningCustomers: 0, paidOrders: 0 };
  const s = (d: string) => st.get(d) ?? empty;
  const ads = (d: string) => sp.get(d) ?? 0;
  const gross = (d: string) => s(d).netSales + s(d).shippingCharged - s(d).cogs;
  const beforeAds = (d: string) => gross(d) - s(d).shippingCost - s(d).paymentFees - s(d).channelFees;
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
  put("contribution", (d) => beforeAds(d) - ads(d));
  put("channelFees", (d) => s(d).channelFees);
  put("mer", (d) => div(s(d).netSales, ads(d)));
  put("grossSales", (d) => s(d).grossSales);
  put("discounts", (d) => s(d).discounts);
  put("returns", (d) => s(d).returns);
  put("units", (d) => s(d).units);
  put("returningCustomers", (d) => s(d).returningCustomers);
  put("newRevenue", (d) => s(d).newRevenue);
  put("returningRevenue", (d) => s(d).returningRevenue);
  put("grossMargin", (d) => div(gross(d), s(d).netSales + s(d).shippingCharged));
  put("netProfit", (d) => beforeAds(d) - ads(d) - (ex.get(d) ?? 0));
  put("poas", (d) => div(beforeAds(d), ads(d)));
  put("ncroas", (d) => div(s(d).newRevenue, ads(d)));
  put("ncac", (d) => div(ads(d), s(d).newCustomers));
  put("affiliateRevenue", (d) => cr.get(`${d}|affiliate`) ?? 0);
  put("emailRevenue", (d) => ml.get(`${d}|email`) ?? 0);
  put("smsRevenue", (d) => ml.get(`${d}|sms`) ?? 0);
  for (const p of ["meta", "google", "tiktok"]) {
    put(`${p}Spend`, (d) => pl.get(`${d}|${p}`) ?? 0);
    put(`${p}Revenue`, (d) => cr.get(`${d}|${p}_paid`) ?? 0);
    put(`${p}PlatRevenue`, (d) => pv.get(`${d}|${p}`) ?? 0);
  }
  put("visitors", (d) => wb.get(d)?.visitors ?? 0);
  put("sessions", (d) => wb.get(d)?.sessions ?? 0);
  put("newVisitors", (d) => wb.get(d)?.newVisitors ?? 0);
  put("sessionCvr", (d) => div(wb.get(d)?.bought ?? 0, wb.get(d)?.sessions ?? 0));
  put("atcRate", (d) => div(wb.get(d)?.atc ?? 0, wb.get(d)?.sessions ?? 0));
  put("checkoutRate", (d) => div(wb.get(d)?.checkout ?? 0, wb.get(d)?.sessions ?? 0));
  return { days, series };
}
