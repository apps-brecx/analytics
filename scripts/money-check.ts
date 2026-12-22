// Profit and Discounts check: every total on the two pages against Home's numbers for the same dates and sales
// channels, and every table against its own total. Part of the page check (scripts/page-check/run.sh).
import { prisma } from "../src/lib/db";
import { discountReport } from "../src/lib/discounts";
import { computeTotals } from "../src/lib/metrics";
import { profitByMonth, profitBySalesChannel, profitReport } from "../src/lib/profit";
import { presetRange, todayKey, type Range } from "../src/lib/tz";

let failed = 0, passed = 0;
const near = (what: string, got: number, want: number, by = 0.011) => {
  if (Math.abs(got - want) <= by) passed++; else { failed++; console.error(`MISMATCH ${what}: ${got} vs ${want}`); }
};
const add = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((t, r) => t + f(r), 0);

async function check(r: Range, channels: string[], tag: string) {
  const [home, p, byCh, d] = await Promise.all([computeTotals(r, channels), profitReport(r, channels), profitBySalesChannel(r, channels), discountReport(r, channels)]);
  for (const k of ["grossSales", "discounts", "returns", "netSales", "shippingCharged", "cogs", "grossProfit", "shippingCost", "paymentFees", "channelFees", "cmBeforeAds", "adSpend", "contribution", "expenses", "netProfit"] as const) near(`${tag} ${k}`, p[k], home[k]);
  near(`${tag} ad platforms`, add(p.ads, (x) => x.value), home.adSpend);
  near(`${tag} expense categories`, add(p.expenseParts, (x) => x.value), home.expenses);
  for (const k of ["orders", "netSales", "cogs"] as const) near(`${tag} sales channels ${k}`, add(byCh, (c) => c[k]), home[k]);
  near(`${tag} sales channels before ads`, add(byCh, (c) => c.beforeAds), home.cmBeforeAds);
  near(`${tag} discounts by promotion`, add(d.rows, (x) => x.given) + d.earlier, home.discounts);
  near(`${tag} discounts by customer`, add(d.buyers, (x) => x.with.given), home.discounts);
  near(`${tag} orders by customer`, add(d.buyers, (x) => x.orders), home.orders);
  near(`${tag} paid orders by customer`, add(d.buyers, (x) => x.paid), home.paidOrders);
  near(`${tag} sales by customer`, add(d.buyers, (x) => x.sales), home.netSales);
  near(`${tag} new-customer sales`, d.buyers[0].sales, home.newRevenue);
}

async function main() {
  const all = (await prisma.salesChannel.findMany({ select: { key: true } })).map((c) => c.key);
  for (const range of ["today", "7d", "30d", "90d"] as const) {
    await check(presetRange(range), all, `${range} all`);
    await check(presetRange(range), ["online_store"], `${range} website`);
  }
  await check(presetRange("30d"), [], "30d no channels");
  for (const m of await profitByMonth(todayKey(), all)) {
    const h = await computeTotals({ from: m.from, to: m.to }, all);
    for (const k of ["orders", "netSales", "cogs", "shippingCost", "adSpend", "expenses", "netProfit"] as const) near(`${m.month} ${k}`, m[k], h[k]);
  }
  console.log(`money check: ${passed} numbers match, ${failed} do not`);
  if (failed) process.exitCode = 1;
}
main().finally(() => prisma.$disconnect());
