// One tool per number, per attribution model, per marketing channel and per breakdown. They are made from the
// dashboard's own lists (Summary cards, the report catalog, models, channel pages), so a number added there gets a
// tool here without anyone writing one, and every value comes from the code the pages use.
import { z } from "zod";
import { ALL_MODELS, MODEL_HELP, MODEL_LABELS, OVERLAPPING_MODELS, type Model } from "../../attribution";
import { attributionTable, LEVELS, modelComparison, platformClaims, surveyComparison, timeToConvert, type Level } from "../../attribution-report";
import { GLOSSARY, isTerm, termText } from "../../glossary";
import { dailyHome } from "../../home-data";
import { isDaily } from "../../home-layout";
import { adTable, channelCredits, channelOverview, journeyStats, orderRows, sourceTable, allChannels, type AdLevel } from "../../marketing";
import { CHANNEL_PAGES } from "../../marketing-links";
import { CARDS, computeTotals, type Fmt } from "../../metrics";
import { DIMS, dimsFor, GRAINS, METRIC, METRICS, plan, type Grain } from "../../reports/catalog";
import { runReport } from "../../reports/engine";
import { ReportSpec, type ReportSpecInput } from "../../reports/spec";
import { cached } from "../../timed";
import { rangeKey, type Range } from "../../tz";
import { channels, chans, compare, compareOf, dates, div, limit, lookback, rangeOf, tool, type Ctx, type DataTool } from "./kit";

// ---------------------------------------------------------------- one tool per number

/** Counts Summary works out on the way to its cards, with no card of their own. */
export const EXTRA: Record<string, [label: string, fmt: Fmt, what: string]> = {
  customers: ["Customers who ordered", "int", "Different customers who placed an order in these dates, new and returning."],
  paidOrders: ["Orders above $0", "int", "Orders placed in these dates worth more than $0. The average order is worked out from these."],
  refundedOrders: ["Refunded orders", "int", "Orders placed in these dates with something returned or refunded."],
  cancelled: ["Cancelled orders", "int", "Orders placed in these dates that were cancelled."],
  uncostedOrders: ["Orders missing a product cost", "int", "Orders with at least one product that has no known cost, so their profit is overstated."],
  uncostedSales: ["Sales missing a product cost", "money", "Net sales of orders with a product that has no known cost."],
  carrierAdjustment: ["Shipping invoice adjustments", "money", "Carrier invoice differences spread over the orders they belong to; already part of shipping cost."],
  contributionMargin: ["Profit margin", "pct", "Profit after ads, before overheads, as a share of net sales."],
  returningRate: ["Returning customer rate", "pct", "Share of the customers who ordered that had ordered before."],
  bounces: ["Visits that left after one page", "int", "Visits with one page and under 10 seconds of activity."],
  pageviews: ["Page views", "int", "Pages opened on syruvia.com by real people."],
  engagedMs: ["Total active time, in milliseconds", "num", "Time all visitors together spent active on the store, in milliseconds."],
  purchaseSessions: ["Visits with a purchase", "int", "Visits that ended in an order."],
  atcSessions: ["Visits with an add to cart", "int", "Visits where something was put in the cart."],
  checkoutSessions: ["Visits that started checkout", "int", "Visits that reached checkout."],
  emailOpens: ["Email opens", "int", "Opens Klaviyo reports. Apple Mail inflates them."],
  smsRecipients: ["Texts delivered", "int", "Text messages delivered, from Klaviyo."],
  smsClicks: ["SMS clicks", "int", "Clicks on links in texts, from Klaviyo."],
  ...Object.fromEntries(Object.entries({ meta: "Meta", google: "Google Ads", tiktok: "TikTok" }).flatMap(([p, name]) => [
    [`${p}Impressions`, [`${name} impressions`, "int", `Times ${name} ads were shown.`]],
    [`${p}Clicks`, [`${name} clicks`, "int", `Clicks on ${name} ads.`]],
    [`${p}PlatPurchases`, [`${name} purchases (platform-reported)`, "num", `Purchases ${name} claims for itself. Platforms overlap, so these are not real order counts.`]],
  ])),
};

const snake = (k: string) => k.replace(/([A-Z])/g, "_$1").toLowerCase();

type Num = { key: string; label: string; fmt: Fmt; about: string };
const about = (k: string, fallback: string) => (isTerm(k) ? termText(k) : fallback);
export const NUMBERS: Num[] = [...new Map<string, Num>([
  ...METRICS.map((m) => [m.key, { key: m.key, label: m.label, fmt: m.fmt, about: about(m.key, m.label) }] as const),
  ...Object.entries(EXTRA).map(([key, [label, fmt, what]]) => [key, { key, label, fmt, about: what }] as const),
  ...CARDS.map((c) => [c.key, { key: c.key, label: c.label, fmt: c.fmt, about: c.formula }] as const),
]).values()];

/** Where the report engine keeps a number: one ad platform's number is the general one with that platform picked. */
function inReports(key: string): { metric: string; platform?: string } | null {
  if (METRIC.has(key)) return { metric: key };
  const m = /^(meta|google|tiktok)(Spend|Revenue|Roas|PlatRevenue|PlatRoas|Cpm|Ctr|Cpc|Impressions|Clicks)$/.exec(key);
  if (!m) return null;
  const general: Record<string, string> = { Spend: "adSpend", Revenue: "creditedRevenue", Roas: "roas", PlatRevenue: "platformClaim", PlatRoas: "platformRoas" };
  return { metric: general[m[2]] ?? m[2].toLowerCase(), platform: m[1] };
}

const grainsOf = (metric: string, dims: string[]) => GRAINS.map((g) => g.key).filter((g) => plan(metric, dims, g).ok);

/** Every way one number can be split: time first, then breakdowns. */
export function waysToSplit(key: string): string[] {
  const r = inReports(key);
  const out = r ? [...grainsOf(r.metric, r.platform ? ["platform"] : []), ...dimsFor(r.metric).filter((d) => !r.platform || (d !== "platform" && plan(r.metric, ["platform", d]).ok))] : [];
  return isDaily(key) && !out.includes("day") ? ["day", ...out] : out;
}

/** Summary's totals, shared by the tools of one question for a minute. */
const totalsOf = (r: Range, ch: string[]) => cached(`mcp:totals:${rangeKey(r)}:${ch.join(",")}`, 60_000, () => computeTotals(r, ch));

const isGrain = (by: string): by is Grain => GRAINS.some((g) => g.key === by);

function numberTool(m: Num): DataTool {
  const ways = waysToSplit(m.key), rep = inReports(m.key);
  const credited = Boolean(rep && Object.values(METRIC.get(rep.metric)!.parts).flat().some((a) => a.startsWith("credit.")));
  return tool(`metric_${snake(m.key)}`, m.label, `${m.label}. ${m.about}`, {
    ...dates, channels, compare,
    ...(ways.length ? { by: z.enum(ways as [string, ...string[]]).optional().describe("Also split it by this") } : {}),
    ...(credited ? { model: z.enum(ALL_MODELS).optional().describe("Default house"), window: lookback } : {}),
  }, async (input, ctx) => {
    const i = input as typeof input & { by?: string; model?: Model; window?: number };
    const r = rangeOf(i), ch = chans(i, ctx), cmp = compareOf(r, i.compare);
    const spec = (across?: ReportSpecInput["across"]): ReportSpecInput => ({
      metrics: [rep!.metric], across, credit: { model: i.model ?? "house", window: i.window ?? 30 }, filters: rep!.platform ? [{ dim: "platform", values: [rep!.platform] }] : [],
    });
    // Another model or lookback than Summary's own: ask the report engine instead.
    const own = !credited || ((i.model ?? "house") === "house" && (i.window ?? 30) === 30);
    const total = async (x: Range) => {
      if (own) { const t = await totalsOf(x, ch); if (m.key in t) return t[m.key]; }
      return (await runReport(spec(), { range: x, channels: ch })).totals["*"][rep!.metric];
    };
    const [value, before] = await Promise.all([total(r), cmp ? total(cmp) : null]);
    let split: unknown;
    if (i.by && rep && ways.includes(i.by) && (i.by !== "day" || plan(rep.metric, rep.platform ? ["platform"] : [], "day").ok)) {
      const x = await runReport(spec(isGrain(i.by) ? { time: i.by } : { dim: i.by }), { range: r, channels: ch });
      split = { rows: x.points.map((p) => ({ key: p.x, label: p.label, value: p.values["*"]?.[rep.metric] ?? null })), notes: x.notes };
    } else if (i.by === "day") {
      const d = await dailyHome(r, ch);
      split = { rows: d.days.map((day, n) => ({ key: day, label: day, value: d.series[m.key]?.[n] ?? null })) };
    }
    return {
      metric: m.key, name: m.label, unit: m.fmt, range: r, salesChannels: ch, value,
      ...(cmp ? { compareRange: cmp, compareValue: before, change: value == null || before == null ? null : div(value - before, Math.abs(before)) } : {}),
      ...(credited ? { model: i.model ?? "house", windowDays: i.window ?? 30 } : {}), ...(split ? { by: i.by, split } : {}),
    };
  });
}

// ---------------------------------------------------------------- one tool per attribution model

const attrRow = (x: Awaited<ReturnType<typeof attributionTable>>[number]) => ({
  key: x.key, name: x.name, channel: x.channel, platform: x.platform, status: x.status, spend: x.spend, impressions: x.impressions, clicks: x.clicks,
  creditedRevenue: x.revenue, creditedOrders: x.orders, creditedNewCustomerOrders: x.newOrders, creditedNewCustomerRevenue: x.newRevenue, creditedProfit: x.profit,
  roas: div(x.revenue, x.spend), costPerOrder: div(x.spend, x.orders), platformClaimedRevenue: x.platValue, platformClaimedPurchases: x.platPurchases,
});

const modelTool = (model: Model) => tool(`attribution_model_${model}`, `Attribution: ${MODEL_LABELS[model]}`,
  `What drove sales by the ${MODEL_LABELS[model]} attribution model: credited sales, orders, profit, spend and ROAS per marketing channel, campaign, ad set or ad. ${MODEL_HELP[model]}`, {
    ...dates, channels, compare, window: lookback, limit,
    level: z.enum(LEVELS as [Level, ...Level[]]).optional().describe("Default channel"),
    channel: z.string().optional().describe("Only this marketing channel, e.g. meta_paid"),
  }, async (i, ctx) => {
    const r = rangeOf(i), cmp = compareOf(r, i.compare), ch = chans(i, ctx), window = i.window ?? 30, level = i.level ?? "channel";
    const read = async (x: Range) => (await attributionTable({ range: x, channels: ch, model, window, level, channel: i.channel ?? null }))
      .filter((x) => !i.channel || x.channel === i.channel).sort((a, b) => b.revenue + b.spend - (a.revenue + a.spend)).map(attrRow);
    const [rows, before] = await Promise.all([read(r), cmp ? read(cmp) : null]);
    return {
      model, windowDays: window, level, range: r, compareRange: cmp, salesChannels: ch, rows, compareRows: before,
      ...(OVERLAPPING_MODELS.includes(model) ? { note: "This model credits one order to every channel clicked, so its total is more than real sales. Don't add the rows up." } : {}),
    };
  });

const MODEL_TOOLS: DataTool[] = [
  tool("compare_attribution_models", "All attribution models side by side", "Credited sales and orders per marketing channel under every attribution model at once (first click, last click, linear, time decay, position, data-driven, our model, Triple...), for one lookback.", { ...dates, channels, window: lookback },
    async (i, ctx) => { const r = rangeOf(i); return { range: r, windowDays: i.window ?? 30, models: MODEL_LABELS, rows: await modelComparison(r, chans(i, ctx), i.window ?? 30) }; }),
  tool("list_attribution_models", "The attribution models we have", "Every attribution model with a plain explanation of how it gives credit, and the lookbacks available.", {},
    async () => ALL_MODELS.map((m) => ({ key: m, name: MODEL_LABELS[m], how: MODEL_HELP[m], overlaps: OVERLAPPING_MODELS.includes(m) }))),
  tool("platform_claims", "What ad platforms claim", "Sales and purchases Meta, Google, TikTok, Klaviyo and Impact claim for themselves, next to what our model credits. Claims overlap each other.", { ...dates, channels },
    async (i, ctx) => { const r = rangeOf(i); const [claims, ours] = await Promise.all([platformClaims(r), attributionTable({ range: r, channels: chans(i, ctx), model: "house", window: 30, level: "channel" })]); return { range: r, claims, ourModel: ours.map((x) => ({ channel: x.channel, creditedRevenue: x.revenue, creditedOrders: x.orders })) }; }),
  tool("time_to_convert", "How long people take to buy", "Days between a buyer's first visit and their order.", { ...dates, channels }, async (i, ctx) => timeToConvert(rangeOf(i), chans(i, ctx))),
  tool("survey_vs_model", "Post-purchase survey vs our model", "What customers answered to \"how did you hear about us\", next to what the model credits to each channel.", { ...dates, channels, window: lookback },
    async (i, ctx) => surveyComparison(rangeOf(i), chans(i, ctx), i.window ?? 30)),
];

// ---------------------------------------------------------------- one tool per marketing channel

const VIEWS = ["overview", "campaigns", "adsets", "ads", "sources", "orders", "journeys"] as const;
const LEVEL: Partial<Record<(typeof VIEWS)[number], AdLevel>> = { campaigns: "campaign", adsets: "adset", ads: "ad" };
const channelTool = (p: (typeof CHANNEL_PAGES)[number]) => {
  const views = VIEWS.filter((v) => p.platform || !LEVEL[v]);
  return tool(`channel_${snake(p.channel)}`, `${p.label}: everything about this channel`,
    `The ${p.label} page: spend, credited sales, orders, profit, visits and the platform's own claim in total and by day${p.platform ? ", its campaigns, ad sets and ads" : ""}, its sources (partners, senders, sites), the orders credited to it, and how long those buyers took.`, {
      ...dates, channels, compare, model: z.enum(ALL_MODELS).optional().describe("Default house"), window: lookback, limit,
      view: z.enum(views as [string, ...string[]]).optional().describe("Default overview"),
      active_only: z.boolean().optional().describe("Campaigns, ad sets, ads: only what is switched on"),
    }, async (i, ctx) => {
      const view = (i.view ?? "overview") as (typeof VIEWS)[number], r = rangeOf(i), cmp = compareOf(r, i.compare);
      const o = { range: r, channels: chans(i, ctx), model: i.model ?? "house", window: i.window ?? 30 };
      const head = { channel: p.channel, name: p.label, range: r, model: o.model, windowDays: o.window, view };
      if (view === "overview") {
        const [now, was] = await Promise.all([channelOverview(p, o), cmp ? channelOverview(p, { ...o, range: cmp }) : null]);
        return { ...head, totals: now.totals, roas: div(now.totals.revenue, now.totals.spend), byDay: now.series, compareRange: cmp, compareTotals: was?.totals ?? null };
      }
      const data = await channelCredits(p, o), level = LEVEL[view];
      if (level) return { ...head, rows: await adTable(p, level, o, data, i.active_only ? "active" : "ran") };
      if (view === "sources") return { ...head, rows: await sourceTable(p, o, data) };
      const orders = orderRows(data, {});
      return view === "orders" ? { ...head, count: orders.length, rows: orders } : { ...head, ...journeyStats(orders) };
    });
};

const allChannelsTool = tool("compare_marketing_channels", "All marketing channels", "Every marketing channel in one table: spend, credited sales, orders, new customers, profit, visits and platform claim.", { ...dates, channels, compare, model: z.enum(ALL_MODELS).optional(), window: lookback },
  async (i, ctx) => {
    const r = rangeOf(i), cmp = compareOf(r, i.compare), o = { channels: chans(i, ctx), model: i.model ?? "house", window: i.window ?? 30 };
    const read = async (range: Range) => (await allChannels({ ...o, range })).map(({ page, ...x }) => ({ channel: page.channel, name: page.label, ...x, roas: div(x.revenue, x.spend) }));
    const [rows, before] = await Promise.all([read(r), cmp ? read(cmp) : null]);
    return { range: r, model: o.model, windowDays: o.window, rows, compareRange: cmp, compareRows: before };
  });

// ---------------------------------------------------------------- one tool per breakdown, and the report engine itself

const breakdownTool = (d: (typeof DIMS)[number]) => {
  const fits = METRICS.filter((m) => dimsFor(m.key).includes(d.key)).map((m) => m.key);
  return tool(`breakdown_by_${snake(d.key)}`, `Numbers by ${d.label.toLowerCase()}`,
    `${fits.length} numbers for each ${d.label.toLowerCase()}, up to 50 rows, biggest first: ${fits.map((k) => METRIC.get(k)!.label).join(", ")}.`, {
      ...dates, channels, limit, model: z.enum(ALL_MODELS).optional().describe("For credited numbers; default house"), window: lookback,
      metrics: z.array(z.enum(fits as [string, ...string[]])).min(1).optional().describe("Default: all that fit; the first one sets the order"),
    }, async (i, ctx) => {
      const r = rangeOf(i), wanted = (i.metrics ?? fits) as string[], lead = wanted[0], ch = chans(i, ctx);
      const rows = new Map<string, Record<string, unknown>>(), notes = new Set<string>();
      let totals: Record<string, unknown> = {};
      // The engine takes eight numbers at a time; the first one goes along each time so every part has the same rows.
      for (let n = 0; n === 0 || n < wanted.length - 1; n += 7) {
        const x = await runReport({ metrics: [lead, ...wanted.slice(1).slice(n, n + 7)], across: { dim: d.key }, credit: { model: i.model ?? "house", window: i.window ?? 30 } }, { range: r, channels: ch });
        for (const p of x.points) rows.set(p.x, { ...(rows.get(p.x) ?? { key: p.x, name: p.label.split("\x01")[0] }), ...p.values["*"] });
        totals = { ...totals, ...x.totals["*"] };
        x.notes.forEach((t) => notes.add(t));
      }
      return { by: d.key, range: r, salesChannels: ch, rows: [...rows.values()], totals, notes: [...notes] };
    });
};

const REPORT_TOOLS: DataTool[] = [
  tool("run_report", "Build any report", "Any mix of up to 8 numbers, along time (day, week, month, hour, weekday) or a breakdown, split by a second breakdown, with filters. Use it for questions one tool doesn't answer, like ROAS by campaign per week. report_options lists the keys.", { ...dates, channels, compare, report: ReportSpec },
    async (i, ctx) => { const r = rangeOf(i); return runReport(i.report, { range: r, compare: compareOf(r, i.compare ?? "none"), channels: chans(i, ctx) }); }),
  tool("report_options", "What a report can show", "Every number and breakdown run_report takes, and which breakdowns fit which number.", {},
    async () => ({ numbers: METRICS.map((m) => ({ key: m.key, name: m.label, unit: m.fmt, breakdowns: dimsFor(m.key).join(",") })), breakdowns: DIMS.map((d) => ({ key: d.key, name: d.label })), time: GRAINS.map((g) => g.key) })),
  tool("explain_metric", "What a number means", "How any number on the dashboard is worked out and where it comes from. Search by name.", { search: z.string().min(2).describe("Part of the number's name, e.g. ROAS") },
    async (i) => {
      const q = i.search.toLowerCase();
      const hits = Object.entries(GLOSSARY).filter(([k, t]) => k.toLowerCase().includes(q) || t.label.toLowerCase().includes(q) || t.what.toLowerCase().includes(q));
      return hits.length ? hits.slice(0, 30).map(([key, t]) => ({ key, ...t })) : `Nothing called "${i.search}". list_metrics names every number.`;
    }),
  tool("list_metrics", "Every number we have", "The name, key and unit of every number that has a tool, with the ways it can be split.", {},
    async () => NUMBERS.map((m) => ({ tool: `metric_${snake(m.key)}`, name: m.label, unit: m.fmt, by: waysToSplit(m.key).join(",") }))),
];

export const METRIC_TOOLS: DataTool[] = [
  ...NUMBERS.map(numberTool), ...ALL_MODELS.map(modelTool), ...MODEL_TOOLS, allChannelsTool, ...CHANNEL_PAGES.map(channelTool), ...DIMS.map(breakdownTool), ...REPORT_TOOLS,
];
export type { Ctx };
