// Day-by-day numbers for the charts on the Summary page. Each series uses the same rules as the matching total
// in computeTotals, so the days of a chart add up to its number tile (rates are worked out per day).
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { HOURS, dailyExpenses, dailySpend, dailyStore } from "./metrics";
import { HUMAN, dayOf } from "./site/common";
import { DAY_ONLY } from "./home-layout";
import { STORE_TZ, eachDay, todayKey, utcBounds, type Range } from "./tz";
import { adWeight, dayCut, dayWeight } from "./day-cut";

const n = (v: unknown) => (v == null ? 0 : Number(v));
const div = (a: number, b: number) => (b ? a / b : 0);

/**
 * `by` "day": one point per day ("YYYY-MM-DD"). "hour": one point per hour of a one-day range ("00" to "23"); figures
 * that only exist per day (Klaviyo, platform-reported revenue) are left out of `series`; ad spend and expenses are
 * split into hours by hourlySpend / hourlyExpenses, so the hours still add up to the day's tiles. `until`: index of the last point that has happened (the current hour when the range is today), so a
 * chart doesn't draw the hours still to come as zero.
 */
export type Daily = { days: string[]; series: Record<string, number[]>; by?: "day" | "hour"; until?: number };

/** The Home charts' numbers: by hour when the dates are a single day, else by day. */
export async function homeSeries(r: Range, channels: string[]): Promise<Daily> {
  if (r.from !== r.to) return { ...(await dailyHome(r, channels)), by: "day" };
  // Hour by hour, a comparison day is drawn whole: each hour is set against the same hour, so no cut is needed.
  const until = r.from === todayKey() ? currentHour() : r.from > todayKey() ? -1 : 23;
  const out = await dailyHome({ from: r.from, to: r.to }, channels, "hour", until);
  return { ...out, by: "hour", until };
}

function currentHour(now = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, hour: "2-digit", hourCycle: "h23" }).format(now)) % 24;
}

/** `until` (hourly only): the last hour that has happened, so costs known only for the whole day are spread over the hours so far. */
export async function dailyHome(r: Range, channels: string[], by: "day" | "hour" = "day", until = 23): Promise<Daily> {
  const b = utcBounds(r);
  const hourly = by === "hour";
  const none = <T,>(): Promise<T[]> => Promise.resolve([]);
  const pattern = hourly ? "HH24" : "YYYY-MM-DD";
  const bucket = (col: Prisma.Sql) => (hourly ? Prisma.sql`to_char((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${STORE_TZ}, ${pattern})` : dayOf(col));
  const ch = channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(channels)})` : Prisma.sql`AND false`;
  const cut = hourly ? null : await dayCut(r);
  const [store, spend, plat, web, mail, credit] = await Promise.all([
    dailyStore(r, channels, by),
    hourly ? hourlySpend(r.from, until) : dailySpend(r),
    hourly ? none<{ day: string; platform: string; spend: unknown; value: unknown }>() : prisma.$queryRaw<{ day: string; platform: string; spend: unknown; value: unknown }[]>`
      SELECT to_char(s.date, 'YYYY-MM-DD') AS day, s.platform, SUM(s.spend * ${adWeight(cut, "s")}) spend, SUM(s."platValue" * ${adWeight(cut, "s")}) value
        FROM "AdStatDaily" s WHERE s.date >= ${new Date(r.from)} AND s.date <= ${new Date(r.to)} GROUP BY 1, 2`,
    // Same rules as webAgg: a new visitor is one first seen on that day.
    prisma.$queryRaw<{ day: string; visitors: number; newVisitors: number; sessions: number; bought: number; atc: number; checkout: number }[]>`
      SELECT ${bucket(Prisma.sql`s."startedAt"`)} AS day, COUNT(DISTINCT s."visitorId")::int visitors,
             COUNT(DISTINCT s."visitorId") FILTER (WHERE ${dayOf(Prisma.sql`v."firstSeen"`)} = ${dayOf(Prisma.sql`s."startedAt"`)} AND v."firstSeen" >= ${b.gte})::int "newVisitors",
             COUNT(*)::int sessions, COUNT(*) FILTER (WHERE s."orderId" IS NOT NULL)::int bought,
             COUNT(*) FILTER (WHERE s."maxStep" >= 4)::int atc, COUNT(*) FILTER (WHERE s."maxStep" >= 6)::int checkout
        FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId"
       WHERE ${HUMAN} AND s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} GROUP BY 1`,
    hourly ? none<{ day: string; channel: string; revenue: unknown }>() : prisma.$queryRaw<{ day: string; channel: string; revenue: unknown }[]>`
      SELECT to_char(e.date, 'YYYY-MM-DD') AS day, e.channel, SUM(e."platRevenue" * ${dayWeight(cut, "e")}) revenue
        FROM "EmailStatDaily" e WHERE e.date >= ${new Date(r.from)} AND e.date <= ${new Date(r.to)} GROUP BY 1, 2`,
    // Ad platform revenue by our model: the same rule as the Home tile (House model, 30-day window, order date).
    prisma.$queryRaw<{ day: string; channel: string; revenue: unknown }[]>`
      SELECT ${bucket(Prisma.sql`o."processedAt"`)} AS day, CASE WHEN c.channel IN ('email', 'sms') THEN 'klaviyo' ELSE c.channel END AS channel, SUM(c.revenue) revenue
        FROM "AttributionCredit" c JOIN "Order" o ON o.id = c."orderId"
       WHERE c.model = 'house' AND c.window = 30 AND (c.channel IN ('meta_paid', 'google_paid', 'tiktok_paid', 'affiliate') OR (c.channel IN ('email', 'sms') AND c.platform = 'klaviyo'))
         AND o."processedAt" >= ${b.gte} AND o."processedAt" < ${b.lt} AND o."cancelledAt" IS NULL ${ch}
       GROUP BY 1, 2`,
  ]);
  const days = hourly ? HOURS : eachDay(r.from, r.to);
  const sp = new Map(spend.map((x) => [x.day, x.spend]));
  const pl = new Map(plat.map((x) => [`${x.day}|${x.platform}`, n(x.spend)]));
  if (hourly) for (const x of spend as HourSpend[]) for (const [p, v] of Object.entries(x.byPlatform)) pl.set(`${x.day}|${p}`, v);
  const pv = new Map(plat.map((x) => [`${x.day}|${x.platform}`, n(x.value)]));
  const cr = new Map(credit.map((x) => [`${x.day}|${x.channel}`, n(x.revenue)]));
  const wb = new Map(web.map((x) => [x.day, x]));
  const st = new Map(store.map((x) => [x.day, x]));
  const ml = new Map(mail.map((x) => [`${x.day}|${x.channel}`, n(x.revenue)]));
  const exp = hourly ? await hourlyExpenses(r, channels, store, until) : await dailyExpenses(r, channels, store);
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
  put("netMargin", (d) => div(beforeAds(d) - ads(d) - (ex.get(d) ?? 0), s(d).netSales));
  put("poas", (d) => div(beforeAds(d), ads(d)));
  put("ncroas", (d) => div(s(d).newRevenue, ads(d)));
  put("ncac", (d) => div(ads(d), s(d).newCustomers));
  put("affiliateRevenue", (d) => cr.get(`${d}|affiliate`) ?? 0);
  put("klaviyoCredited", (d) => cr.get(`${d}|klaviyo`) ?? 0);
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
  if (hourly) for (const k of DAY_ONLY) delete series[k];
  return { days, series };
}

type HourSpend = { day: string; spend: number; byPlatform: Record<string, number> };

/**
 * One day's ad spend by store hour, adding up to the day's ad spend tile. Each platform's day total (as the tile
 * counts it) is split by that platform's own hourly spend (Meta, Google Ads). Spend only known for the whole day
 * (TikTok, Impact commissions, spend typed in on the Costs page) is spread evenly over the hours so far.
 */
export async function hourlySpend(day: string, until: number): Promise<HourSpend[]> {
  const date = new Date(day);
  const [totals, manual, hours] = await Promise.all([
    prisma.adStatDaily.groupBy({ by: ["platform"], where: { date }, _sum: { spend: true } }),
    prisma.manualSpend.groupBy({ by: ["channel"], where: { date }, _sum: { amount: true } }),
    prisma.adSpendHourly.groupBy({ by: ["platform", "hour"], where: { date }, _sum: { spend: true } }),
  ]);
  const out = HOURS.map((h) => ({ day: h, spend: 0, byPlatform: {} as Record<string, number> }));
  const last = Math.max(0, Math.min(23, until));
  const add = (platform: string, total: number) => {
    if (!total) return;
    const shares = HOURS.map((_, h) => n(hours.find((x) => x.platform === platform && x.hour === h)?._sum.spend));
    const sum = shares.reduce((a, b) => a + b, 0);
    out.forEach((o, h) => {
      const v = sum > 0 ? total * shares[h] / sum : h <= last ? total / (last + 1) : 0;
      o.spend += v;
      o.byPlatform[platform] = (o.byPlatform[platform] ?? 0) + v;
    });
  };
  for (const t of totals) add(t.platform, n(t._sum.spend));
  for (const m of manual) add(`manual:${m.channel}`, n(m._sum.amount));
  return out;
}

/** Custom expenses by store hour: costs per sale follow each hour's sales; monthly and one-time costs are spread over the hours so far. */
async function hourlyExpenses(r: Range, channels: string[], hours: { netSales: number; orders: number; units: number }[], until: number): Promise<number[]> {
  const fixed = (await dailyExpenses(r, channels, [{ day: r.from, netSales: 0, orders: 0, units: 0 }]))[0];
  const withSales = await dailyExpenses(r, channels, hours.map((x) => ({ day: r.from, netSales: x.netSales, orders: x.orders, units: x.units })));
  const last = Math.max(0, Math.min(23, until));
  return withSales.map((v, h) => v - fixed + (h <= last ? fixed / (last + 1) : 0));
}
