// Custom reports check: runs the report engine against a database with data in it and fails if any number differs
// from what the existing pages show for the same dates and sales channels (Summary, daily chart, Products page).
// Part of the page check (scripts/page-check/run.sh); run alone with:  npx tsx scripts/reports-check.ts
import { prisma } from "../src/lib/db";
import { computeTotals, dailyStore } from "../src/lib/metrics";
import { productTable } from "../src/lib/products";
import { DIMS, plan } from "../src/lib/reports/catalog";
import { behind, dimValues, runReport, ReportError, type Ctx } from "../src/lib/reports/engine";
import { adTable, channelCredits } from "../src/lib/marketing";
import { CHANNEL_PAGES } from "../src/lib/marketing-links";
import { addDayKey, presetRange, type Range } from "../src/lib/tz";

let failed = 0, passed = 0;
const close = (a: number | null | undefined, b: number | null | undefined) => Math.abs((a ?? 0) - (b ?? 0)) <= Math.max(0.011, Math.abs(b ?? 0) * 1e-9);
function same(what: string, got: number | null | undefined, want: number | null | undefined) {
  if (close(got, want)) passed++;
  else { failed++; console.error(`MISMATCH ${what}: report ${got} vs page ${want}`); }
}

// Summary numbers that a report can show, by the same key.
const SAME_KEY = ["totalSales", "netSales", "grossSales", "orders", "units", "discounts", "returns", "refundRate", "shippingCharged", "taxes", "newRevenue",
  "returningRevenue", "aov", "unitsPerOrder", "newCustomers", "returningCustomers", "cogs", "grossProfit", "grossMargin", "shippingCost", "paymentFees", "channelFees",
  "cmBeforeAds", "contribution", "adSpend", "mer", "ncac", "ncroas", "sessions", "visitors", "newVisitors", "buyers", "sessionCvr", "visitorToBuyer", "atcRate",
  "checkoutRate", "checkoutCompletion", "bounceRate", "pagesPerSession", "avgEngagedSec", "expenses", "netProfit", "netMargin", "profitPerOrder", "costCoverage",
  "contributionMargin", "cac", "poas", "breakEvenRoas", "returningRate", "refundedOrders", "pageviews", "purchaseSessions", "atcSessions", "checkoutSessions", "bounces",
  "emailRecipients", "emailOpens", "emailClicks", "emailRevenue", "smsRecipients", "smsClicks", "smsRevenue",
  ...["meta", "google"].flatMap((p) => ["Spend", "Revenue", "Roas", "PlatRevenue", "PlatRoas", "PlatPurchases", "Impressions", "Clicks", "Ctr", "Cpm", "Cpc"].map((x) => p + x))];
// The same number under another name on the pages.
const OTHER_KEY: Record<string, string> = { customersOrdered: "customers", cancelledOrders: "cancelled" };

async function totals(r: Range, channels: string[], tag: string) {
  const ctx: Ctx = { range: r, channels };
  const [page, rep] = await Promise.all([computeTotals(r, channels), runReport({ metrics: SAME_KEY.slice(0, 8) }, ctx)]);
  // Up to 8 numbers per block, so in batches.
  const all = { ...rep.totals["*"] };
  for (let i = 8; i < SAME_KEY.length; i += 8) Object.assign(all, (await runReport({ metrics: SAME_KEY.slice(i, i + 8) }, ctx)).totals["*"]);
  for (const k of SAME_KEY) if (k !== "costCoverage" || page.netSales) same(`${tag} ${k}`, all[k], page[k] === 0 && all[k] == null ? null : page[k]);
  const others = await runReport({ metrics: Object.keys(OTHER_KEY) }, ctx);
  for (const [k, on] of Object.entries(OTHER_KEY)) same(`${tag} ${k}`, others.totals["*"][k], page[on]);
  // One platform: spend, platform claim and our credited sales.
  for (const p of ["meta", "google"]) {
    const s = await runReport({ metrics: ["adSpend", "platformClaim", "impressions", "clicks"], filters: [{ dim: "platform", values: [p] }] }, ctx);
    same(`${tag} ${p} spend`, s.totals["*"].adSpend, page[`${p}Spend`]);
    same(`${tag} ${p} platform claim`, s.totals["*"].platformClaim, page[`${p}PlatRevenue`]);
    same(`${tag} ${p} clicks`, s.totals["*"].clicks, page[`${p}Clicks`]);
    const c = await runReport({ metrics: ["creditedRevenue"], filters: [{ dim: "marketingChannel", values: [`${p}_paid`] }] }, ctx);
    same(`${tag} ${p} credited`, c.totals["*"].creditedRevenue, page[`${p}Revenue`]);
  }
  // A split adds back up to the total for numbers that add up.
  const bySplit = await runReport({ metrics: ["netSales", "orders", "adSpend"], split: "salesChannel", top: 50 }, ctx).catch((e) => e as ReportError);
  if (!(bySplit instanceof ReportError)) { failed++; console.error(`${tag}: ad spend split by sales channel should be refused`); } else passed++;
  const ch = await runReport({ metrics: ["netSales", "orders", "cogs"], split: "salesChannel", top: 50 }, ctx);
  for (const m of ["netSales", "orders", "cogs"]) same(`${tag} ${m} by sales channel adds up`, ch.series.reduce((t, s) => t + (ch.totals[s.key][m] ?? 0), 0), page[m]);
}

async function daily(r: Range, channels: string[], tag: string) {
  const [page, rep] = await Promise.all([dailyStore(r, channels), runReport({ metrics: ["netSales", "orders", "units", "totalSales", "cogs", "grossSales"], across: { time: "day" } }, { range: r, channels })]);
  same(`${tag} day count`, rep.points.length, page.length);
  page.forEach((d, i) => {
    const v = rep.points[i]?.values["*"] ?? {};
    for (const k of ["netSales", "orders", "units", "totalSales", "cogs", "grossSales"] as const) same(`${tag} ${d.day} ${k}`, v[k], d[k]);
  });
  // Weeks and months add up to the same total as days.
  for (const g of ["week", "month", "weekday"] as const) {
    const w = await runReport({ metrics: ["netSales"], across: { time: g } }, { range: r, channels });
    same(`${tag} ${g}s add up`, w.points.reduce((t, p) => t + (p.values["*"].netSales ?? 0), 0), page.reduce((t, d) => t + d.netSales, 0));
  }
}

async function products(r: Range, channels: string[], tag: string) {
  const page = await productTable(r, channels);
  const rep = await runReport({ metrics: ["netSales", "units", "orders", "grossSales", "discounts", "returns", "cogs", "productProfit"], across: { dim: "product" } }, { range: r, channels });
  const got = new Map(rep.points.map((p) => [p.x, p.values["*"]]));
  for (const p of page.slice(0, 50)) {
    const v = got.get(p.key);
    same(`${tag} ${p.title} net sales`, v?.netSales, p.revenue);
    same(`${tag} ${p.title} units`, v?.units, p.units);
    same(`${tag} ${p.title} orders`, v?.orders, p.orders);
    same(`${tag} ${p.title} returns`, v?.returns, p.returns);
    same(`${tag} ${p.title} cost`, v?.cogs, p.cogs);
    same(`${tag} ${p.title} profit`, v?.productProfit, p.revenue - p.cogs);
  }
  // The 4-product example: those products alone, each as a line plus the combined line.
  const four = page.slice(0, 4);
  if (four.length) {
    const c = await runReport({ metrics: ["netSales", "units"], across: { time: "day" }, split: "product", combined: true, filters: [{ dim: "product", values: four.map((p) => p.key) }] }, { range: r, channels });
    same(`${tag} combined net sales`, c.totals.__combined.netSales, four.reduce((t, p) => t + p.revenue, 0));
    same(`${tag} combined units`, c.totals.__combined.units, four.reduce((t, p) => t + p.units, 0));
    same(`${tag} combined line adds up by day`, c.points.reduce((t, p) => t + (p.values.__combined.netSales ?? 0), 0), c.totals.__combined.netSales);
    same(`${tag} 4 lines`, c.series.filter((s) => s.kind === "value").length, four.length);
    // Others: everything outside the top 2 adds up with the top 2 to the whole.
    const o = await runReport({ metrics: ["netSales"], split: "product", top: 2 }, { range: r, channels });
    same(`${tag} top 2 + others`, o.series.reduce((t, s) => t + (o.totals[s.key].netSales ?? 0), 0), page.reduce((t, p) => t + p.revenue, 0));
  }
}

/** Every breakdown runs with every kind of number it fits, its rows add up to the total, and its values can be filtered and opened. */
async function breakdowns(r: Range, channels: string[], tag: string) {
  const ctx: Ctx = { range: r, channels };
  // One adding-up number per area, so each breakdown is tried in every place it is read from.
  const PROBE: Record<string, string> = { sales: "netSales", lines: "productProfit", orders: "shippingCost", credit: "creditedRevenue", ads: "adSpend", web: "bounces", pages: "pageviews", views: "productViewCount", carts: "cartAdds", searches: "storeSearches", codes: "codesTried", email: "emailRecipients" };
  const totals = new Map<string, number | null>();
  for (const m of new Set(Object.values(PROBE))) totals.set(m, (await runReport({ metrics: [m] }, ctx)).totals["*"][m]);
  const one = async (d: (typeof DIMS)[number]) => {
    for (const a of d.areas) {
      const m = PROBE[a];
      if (!plan(m, [d.key]).ok) { failed++; console.error(`${tag} ${m} by ${d.key} should work`); continue; }
      try {
        const x = await runReport({ metrics: [m], split: d.key, top: 2 }, ctx);
        // Page views by page come from the page events, the total from the visits: only the split's own rows can be compared.
        if (a !== "pages" && a !== "lines") same(`${tag} ${m} by ${d.key} adds up`, x.series.reduce((t, s) => t + (x.totals[s.key][m] ?? 0), 0), totals.get(m));
        const first = x.series.find((s) => s.kind === "value");
        if (!first) continue;
        const only = await runReport({ metrics: [m], across: { time: a === "ads" || a === "email" ? "day" : "hour" }, filters: [{ dim: d.key, values: [first.key] }] }, ctx);
        same(`${tag} ${m} only ${d.key} ${first.key}`, only.totals["*"][m], x.totals[first.key][m]);
        const b = await behind({ metrics: [m], split: d.key }, ctx, { x: null, split: first.key });
        if (b.kind === "none" ? !["ads", "email"].includes(a) : ["web", "searches"].includes(a) && !b.total) { failed++; console.error(`${tag} nothing behind ${m} by ${d.key} = ${first.key}`); } else passed++;
      } catch (e) { failed++; console.error(`${tag} ${m} by ${d.key}: ${(e as Error).message.slice(0, 400)}`); }
    }
    try {
      const all = await dimValues(d.key, ctx), v = all[0];
      if (v) { const hit = await dimValues(d.key, ctx, v.label.slice(0, 12)); if (!hit.some((h) => h.key === v.key)) { failed++; console.error(`${tag} searching ${d.key} for "${v.label}" doesn't find it`); } else passed++; }
    } catch (e) { failed++; console.error(`${tag} values of ${d.key}: ${(e as Error).message.slice(0, 400)}`); }
  };
  const queue = [...DIMS];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let d = queue.shift(); d; d = queue.shift()) await one(d); }));
}

/** Campaigns, ad sets and ads show the spend and credited sales of the channel's own page. */
async function ads(r: Range, channels: string[], tag: string) {
  for (const p of CHANNEL_PAGES.filter((x) => ["meta", "google"].includes(x.platform ?? "") && x.channel.endsWith("_paid"))) {
    const o = { range: r, channels, model: "house", window: 30 }, data = await channelCredits(p, o);
    for (const level of ["campaign", "adset", "ad"] as const) {
      const page = await adTable(p, level, o, data, "ran");
      const rep = await runReport({ metrics: ["adSpend", "creditedRevenue", "clicks"], split: level, top: 50, filters: [{ dim: "platform", values: [p.platform!] }] }, { range: r, channels });
      for (const x of page.filter((y) => y.id && y.key)) {
        const v = rep.totals[`${p.platform}:${x.key}`];
        if (!v) continue; // past the top 50
        same(`${tag} ${level} ${x.name} spend`, v.adSpend, x.spend);
        same(`${tag} ${level} ${x.name} credited`, v.creditedRevenue, x.revenue);
        same(`${tag} ${level} ${x.name} clicks`, v.clicks, x.clicks);
      }
      same(`${tag} ${p.platform} credited by ${level} adds up`, rep.series.reduce((t, s) => t + (rep.totals[s.key].creditedRevenue ?? 0), 0), data.credits.reduce((t, c) => t + c.revenue, 0));
    }
  }
}

async function compare(r: Range, prev: Range, channels: string[], tag: string) {
  const a = await runReport({ metrics: ["netSales", "sessions", "adSpend"], across: { time: "day" } }, { range: r, compare: prev, channels });
  const b = await runReport({ metrics: ["netSales", "sessions", "adSpend"] }, { range: prev, channels });
  for (const m of ["netSales", "sessions", "adSpend"]) same(`${tag} compare ${m}`, a.compare?.totals["*"][m], b.totals["*"][m]);
}

async function main() {
  const chans = (await prisma.salesChannel.findMany({ select: { key: true } })).map((c) => c.key);
  if (!chans.length) throw new Error("No sales channels: load data first (npx tsx scripts/seed-demo.ts).");
  const ranges: [string, Range][] = (["today", "yesterday", "7d", "30d", "90d"] as const).map((p) => [p, presetRange(p)]);
  for (const [tag, r] of ranges) {
    await totals(r, chans, `${tag} all`);
    await totals(r, chans.slice(0, 1), `${tag} ${chans[0]}`);
    await daily(r, chans, `${tag} daily`);
    await products(r, chans, `${tag} products`);
  }
  const r = presetRange("30d");
  await Promise.all([breakdowns(r, chans, "30d breakdowns"), ads(r, chans, "30d ads")]);
  await compare(r, { from: addDayKey(r.from, -30), to: addDayKey(r.to, -30) }, chans, "30d");
  console.log(`reports check: ${passed} numbers match, ${failed} differ`);
  await prisma.$disconnect();
  if (failed) process.exit(1);
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
