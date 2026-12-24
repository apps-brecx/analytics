// What the chat assistant can look at. The metric tools call the same
// functions the pages call, so its numbers match the dashboard exactly; the
// SQL tool is for everything the pages don't already add up.
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { prisma } from "../db";
import { ALL_MODELS, WINDOWS } from "../attribution";
import { attributionTable, LEVELS } from "../attribution-report";
import type { Filters } from "../filters";
import { freshness } from "../live/freshness";
import { computeTotals, dailySpend, dailyStore } from "../metrics";
import { snapshot } from "../snapshot";
import { dayKey, daysBetween, previousPeriod, previousYear, sameTimeOfDay, type Range } from "../tz";
import { runReadOnly, sqlErrorMessage } from "./sql";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");
const range = { from: day.describe("First day, YYYY-MM-DD, store time zone"), to: day.describe("Last day (inclusive), YYYY-MM-DD") };
const channels = z.array(z.string()).optional().describe("Sales channel keys to count. Leave out for the ones selected on the page the owner is looking at, or the dashboard's usual ones when there is no page.");

const round = (v: number) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0);
const roundAll = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round(v)]));

export type ToolCtx = { filters: Filters };
type Def<S extends z.ZodType> = { name: string; description: string; schema: S; status: (i: z.infer<S>) => string; run: (i: z.infer<S>, ctx: ToolCtx) => Promise<unknown> };
const def = <S extends z.ZodType>(d: Def<S>) => d;

function checkRange(r: Range) {
  if (r.from > r.to) throw new Error("`from` is after `to`.");
  if (daysBetween(r.from, r.to) > 1100) throw new Error("Range too long: three years at most per call.");
}

export const TOOLS = [
  def({
    name: "get_metrics",
    description:
      "Every number card on the Summary page for a date range, computed by the dashboard's own code: sales, orders, AOV, COGS, shipping cost, fees, ad spend, profit and margins, MER, CAC, each ad platform's spend and ROAS (our model and the platform's claim), website visitors and conversion, email and SMS. Use this for any headline number so the answer matches what the dashboard shows. Returns the period and, unless compare is \"none\", the comparison period.",
    schema: z.object({ ...range, channels, compare: z.enum(["previous_period", "previous_year", "none"]).optional().describe("Default previous_period") }),
    status: (i) => `Adding up the numbers for ${i.from} to ${i.to}`,
    run: async (i, ctx) => {
      const r = { from: i.from, to: i.to };
      checkRange(r);
      const ch = i.channels ?? ctx.filters.channels;
      const whole = i.compare === "none" ? null : i.compare === "previous_year" ? previousYear(r) : previousPeriod(r);
      const cmp = whole && sameTimeOfDay(whole, r);
      const [cur, prev] = await Promise.all([computeTotals(r, ch), cmp ? computeTotals(cmp, ch) : null]);
      return { range: r, salesChannels: ch, metrics: roundAll(cur), compareRange: cmp, compareMetrics: prev ? roundAll(prev) : null };
    },
  }),
  def({
    name: "get_daily_series",
    description: "One row per day (store time zone) for a date range: orders, net sales, total sales, COGS, shipping cost, payment fees, new customers and ad spend. Use it for trends, best and worst days, and to see when something changed.",
    schema: z.object({ ...range, channels }),
    status: (i) => `Reading each day from ${i.from} to ${i.to}`,
    run: async (i, ctx) => {
      const r = { from: i.from, to: i.to };
      checkRange(r);
      if (daysBetween(r.from, r.to) > 400) throw new Error("400 days at most per call; use query_database with a weekly or monthly GROUP BY for longer spans.");
      const ch = i.channels ?? ctx.filters.channels;
      const [store, spend] = await Promise.all([dailyStore(r, ch), dailySpend(r)]);
      return { range: r, salesChannels: ch, days: store.map((d, n) => ({ ...roundAll({ orders: d.orders, netSales: d.netSales, totalSales: d.totalSales, cogs: d.cogs, shippingCost: d.shippingCost, paymentFees: d.paymentFees, marketplaceFees: d.channelFees, newCustomers: d.newCustomers, adSpend: spend[n]?.spend ?? 0 }), day: d.day })) };
    },
  }),
  def({
    name: "get_attribution",
    description:
      "The Attribution page's table: revenue, orders, new-customer orders and profit our own model credits to each marketing channel, next to spend and what the platform claims for itself. level \"channel\" covers every marketing channel; \"campaign\", \"adset\" and \"ad\" break one paid channel down (pass channel, e.g. meta_paid).",
    schema: z.object({
      ...range, channels,
      level: z.enum(LEVELS as [string, ...string[]]).optional().describe("Default channel"),
      channel: z.string().optional().describe("Marketing channel to break down when level is campaign, adset or ad, e.g. meta_paid"),
      model: z.enum(ALL_MODELS as unknown as [string, ...string[]]).optional().describe("Attribution model. Leave out to use the one selected on the page (house by default)."),
      window: z.number().int().optional().describe(`Attribution window in days, one of ${WINDOWS.join(", ")}. Leave out to use the page's.`),
    }),
    status: (i) => `Checking which ${i.level && i.level !== "channel" ? `${i.level}s` : "channels"} drove sales`,
    run: async (i, ctx) => {
      const r = { from: i.from, to: i.to };
      checkRange(r);
      const window = i.window ?? ctx.filters.window;
      if (!WINDOWS.includes(window)) throw new Error(`window must be one of ${WINDOWS.join(", ")}.`);
      const model = i.model ?? ctx.filters.model, ch = i.channels ?? ctx.filters.channels;
      const level = (i.level ?? "channel") as (typeof LEVELS)[number];
      const rows = await attributionTable({ range: r, channels: ch, model, window, level, channel: i.channel ?? null });
      const out = rows.sort((a, b) => b.revenue + b.spend - (a.revenue + a.spend)).slice(0, 80)
        .map((x) => ({ key: x.key, name: x.name, channel: x.channel, platform: x.platform, status: x.status ?? undefined, ...roundAll({ spend: x.spend, impressions: x.impressions, clicks: x.clicks, creditedOrders: x.orders, creditedNewCustomerOrders: x.newOrders, creditedRevenue: x.revenue, creditedNewCustomerRevenue: x.newRevenue, creditedProfit: x.profit, platformClaimedPurchases: x.platPurchases, platformClaimedRevenue: x.platValue }) }));
      return { range: r, salesChannels: ch, model, windowDays: window, level, rows: out, ...(rows.length > 80 ? { note: `Top 80 of ${rows.length} rows by revenue plus spend.` } : {}) };
    },
  }),
  def({
    name: "get_store_snapshot",
    description:
      "A wide look at one date range in a single call: totals and previous-period totals, credited revenue by marketing channel, the website funnel (all, by device, by channel), the top 25 products (orders, units, revenue, COGS, views, add to cart, repeat buyers), top landing pages, on-site searches, friction (rage clicks, dead clicks, errors), the customer summary and recent anomalies. Good first call for open questions like \"what's going on\" or \"where am I losing money\".",
    schema: z.object({ ...range, channels }),
    status: (i) => `Taking a wide look at ${i.from} to ${i.to}`,
    run: async (i, ctx) => {
      const r = { from: i.from, to: i.to };
      checkRange(r);
      return snapshot({ ...ctx.filters, preset: "custom", range: r, compare: "previous_period", compareRange: sameTimeOfDay(previousPeriod(r), r), channels: i.channels ?? ctx.filters.channels });
    },
  }),
  def({
    name: "get_data_status",
    description: "How fresh and complete the data is: when each source (orders, costs, Meta, Google, TikTok, Klaviyo, attribution) last updated and whether its last run failed, when our website pixel started tracking, the first and last order dates, and how much of the last 30 days of sales has a product cost. Call it when a number looks wrong, missing or stale, or when the owner asks if the data can be trusted.",
    schema: z.object({}),
    status: () => "Checking how fresh the data is",
    run: async (_i, ctx) => {
      const [fresh, sync, firstSession, orders, cost] = await Promise.all([
        freshness(),
        prisma.syncStatus.findMany({ orderBy: { source: "asc" } }),
        prisma.webSession.aggregate({ _min: { startedAt: true } }),
        prisma.order.aggregate({ where: { test: false }, _min: { processedAt: true }, _max: { processedAt: true }, _count: true }),
        computeTotals({ from: dayKey(new Date(Date.now() - 29 * 86400_000)), to: dayKey(new Date()) }, ctx.filters.channels),
      ]);
      return {
        now: new Date().toISOString(),
        sources: fresh.map((f) => ({ source: f.label, state: f.state, lastUpdated: f.at?.toISOString() ?? null, note: f.note })),
        syncRuns: sync.map((s) => ({ source: s.source, ranAt: s.ranAt?.toISOString() ?? null, ok: s.ok, rows: s.rows, message: s.message?.slice(0, 200) ?? null })),
        pixelTrackingSince: firstSession._min.startedAt ? dayKey(firstSession._min.startedAt) : null,
        orders: { count: orders._count, first: orders._min.processedAt ? dayKey(orders._min.processedAt) : null, last: orders._max.processedAt?.toISOString() ?? null },
        last30Days: { cogsCoverage: round(cost.costCoverage), ordersWithoutFullCost: cost.uncostedOrders, netSalesWithoutFullCost: round(cost.uncostedSales) },
        salesChannels: ctx.filters.allChannels.map((c) => ({ key: c.key, name: c.name, countedByDefault: c.included, orders: c.orderCount })),
      };
    },
  }),
  def({
    name: "query_database",
    description:
      "Run one read-only SQL SELECT against the dashboard's Postgres database, for anything the other tools don't add up: a single order or product, a custom breakdown, a cohort, a list, a cross-check. The tables and columns are in your instructions. At most 200 rows come back and the query stops after 15 seconds, so aggregate in SQL instead of pulling raw rows. Give every output column its own name.",
    schema: z.object({
      sql: z.string().min(1).describe("One PostgreSQL SELECT statement (may start with WITH). Double-quote table and camelCase column names."),
      reason: z.string().min(1).describe("A few plain words on what this looks up, shown to the owner while it runs, e.g. \"orders by sales channel last week\""),
    }),
    status: (i) => `Looking up ${i.reason.replace(/[.\s]+$/, "").slice(0, 90)}`,
    run: async (i) => {
      try { return await runReadOnly(i.sql); } catch (e) { throw new Error(sqlErrorMessage(e)); }
    },
  }),
];

export type ToolName = (typeof TOOLS)[number]["name"];

/** Tool definitions for the API. Built once; the order and text never change, so the prompt cache holds. */
export const TOOL_PARAMS: Anthropic.Beta.Messages.BetaTool[] = TOOLS.map((t) => ({
  name: t.name,
  description: t.description,
  input_schema: z.toJSONSchema(t.schema, { target: "draft-2020-12" }) as Anthropic.Beta.Messages.BetaTool.InputSchema,
  eager_input_streaming: true,
}));

export type ToolOutcome = { ok: true; status: string; content: string } | { ok: false; status: string; content: string };

/** Validate the model's input and run the tool. Never throws: a failure comes back as text the model can act on. */
export async function runTool(name: string, input: unknown, ctx: ToolCtx): Promise<ToolOutcome> {
  const t = TOOLS.find((x) => x.name === name) as Def<z.ZodType> | undefined;
  if (!t) return { ok: false, status: "", content: `Unknown tool "${name}".` };
  const parsed = t.schema.safeParse(input);
  if (!parsed.success) return { ok: false, status: "", content: `Invalid input: ${parsed.error.issues.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; ")}` };
  const status = t.status(parsed.data);
  try {
    return { ok: true, status, content: JSON.stringify(await t.run(parsed.data, ctx)) };
  } catch (e) {
    return { ok: false, status, content: (e instanceof Error ? e.message : String(e)).slice(0, 800) };
  }
}

/** The status line for a call, before it runs (falls back to a generic line on bad input). */
export function toolStatus(name: string, input: unknown): string {
  const t = TOOLS.find((x) => x.name === name) as Def<z.ZodType> | undefined;
  const parsed = t?.schema.safeParse(input);
  return t && parsed?.success ? t.status(parsed.data) : "Looking at the data";
}
