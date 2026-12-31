// The report builder's AI: turns a sentence into a chart (or a template, or a change to every chart), using only
// numbers and breakdowns from the catalog and real product, campaign and channel names from the database. What it
// returns is checked against the catalog before the builder uses it, and any names it isn't sure of come back as
// questions with choices, never as guesses.
import { Prisma } from "@prisma/client";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { prisma } from "../db";
import { chatClient } from "../chat/run";
import { unusable, withSchemaRetry } from "../structured";
import { addDayKey, presetRange, todayKey, utcBounds, type Range } from "../tz";
import { CHART_TYPES, ChartSpec, autoTitle, toEngine, type ChartSpec as Spec } from "./blocks";
import { DIMS, GRAINS, METRICS, dimsFor, whatIs } from "./catalog";
import { fixedValues, valueLabel } from "./labels";
import { checkSpec } from "./spec";
import { TEMPLATES } from "./templates";
import { PRODUCT_LABEL } from "./areas";
import { distinct } from "./engine";

const MODEL = process.env.AI_REPORTS_MODEL || "claude-opus-5-6";
const PRESETS = ["today", "yesterday", "7d", "14d", "30d", "90d", "mtd", "qtd", "ytd", "custom"] as const;

const Out = z.object({
  action: z.enum(["chart", "template", "every_chart", "none"]).describe("chart = build or change one chart; template = the person wants a whole ready-made report; every_chart = change every chart in the report the same way (only when asked from a report page); none = can't be done"),
  template: z.string().nullable().describe("Template key when action is template"),
  chart: z.object({
    title: z.string(),
    metrics: z.array(z.string()).describe("1-6 number keys from the catalog"),
    x: z.string().nullable().describe("Bottom axis: a time key (day, week, month, hour, weekday), a breakdown key, or null for one total"),
    split: z.string().nullable().describe("Breakdown key for one line or bar per value, or null"),
    filters: z.array(z.object({ dim: z.string(), values: z.array(z.string()).describe("Value keys exactly as listed"), labels: z.array(z.string()).describe("Display names, same order") })),
    topN: z.number().int().describe("How many split values to show before the rest go to Others (0 = all)"),
    combined: z.boolean().describe("Also draw the chosen split values added together"),
    chart: z.enum(CHART_TYPES),
    compare: z.boolean().describe("Show the comparison period"),
    sortAsc: z.boolean().describe("For tables: smallest first (e.g. worst ROAS first)"),
  }).nullable(),
  every_chart: z.object({ x: z.string().nullable().describe("Change every chart that is by day/week/month to this time key"), compare: z.boolean().nullable() }).nullable(),
  dates: z.object({ preset: z.enum(PRESETS), from: z.string().nullable(), to: z.string().nullable() }).nullable().describe("Only when the person names dates"),
  compare_with: z.enum(["previous_period", "previous_year", "none"]).nullable().describe("Only when the person asks to compare with something"),
  steps: z.array(z.string()).describe("What you set up, in short plain sentences for the person, max 6. Name the products, campaigns or channels you used."),
  ask: z.array(z.object({
    question: z.string().describe("e.g. '\"vanilla\" matches 3 products. Which one?'"),
    dim: z.string(),
    options: z.array(z.object({ key: z.string(), label: z.string() })).describe("2-8 choices, value keys exactly as listed"),
    multi: z.boolean(),
  })).describe("Questions when a name matches several values, or the person said 'N products' without naming them (offer the N best sellers as the first options). Empty when nothing is unclear."),
});
export type AiOut = z.infer<typeof Out>;

type Names = { dim: string; key: string; label: string; extra?: string }[];

/** Real names the AI may use: products (best sellers first), campaigns, sales channels, marketing channels. */
async function names(range: Range, channels: string[]): Promise<Names> {
  const b = utcBounds({ from: addDayKey(range.to, -89), to: range.to });
  const [products, campaigns, chans, mkt] = await Promise.all([
    prisma.$queryRaw<{ key: string; label: string; net: unknown }[]>`
      SELECT COALESCE(l."productId", lower(l.sku), l.title) key, ${PRODUCT_LABEL} label, SUM(s.gross - s.discounts - s.returns) net
        FROM "SaleLine" s JOIN "OrderLine" l ON l.id = s."lineId" JOIN "Order" o ON o.id = s."orderId" LEFT JOIN "Product" p ON p.id = l."productId"
       WHERE NOT o.test AND s."happenedAt" >= ${b.gte} AND s."happenedAt" < ${b.lt} ${channels.length ? prismaIn(channels) : prismaNone()}
       GROUP BY 1 ORDER BY 3 DESC NULLS LAST LIMIT 250`,
    prisma.$queryRaw<{ key: string; label: string; spend: unknown }[]>`
      SELECT s.platform || ':' || s."campaignId" key, MAX(e.name) label, SUM(s.spend) spend FROM "AdStatDaily" s
        LEFT JOIN "AdEntity" e ON e.id = s.platform || ':campaign:' || s."campaignId"
       WHERE s.date >= ${new Date(addDayKey(range.to, -89))} GROUP BY 1 ORDER BY 3 DESC LIMIT 120`,
    prisma.salesChannel.findMany({ orderBy: { orderCount: "desc" }, take: 40 }),
    prisma.$queryRaw<{ channel: string }[]>`SELECT DISTINCT channel FROM "AttributionCredit" WHERE model = 'house' LIMIT 60`,
  ]);
  return [
    ...distinct(products).map((p, i) => ({ dim: "product", key: p.key, label: p.label, extra: `#${i + 1} seller, $${Math.round(Number(p.net ?? 0))} in 90 days` })),
    ...campaigns.map((c) => ({ dim: "campaign", key: c.key, label: c.label ?? c.key, extra: `${c.key.split(":")[0]}, $${Math.round(Number(c.spend ?? 0))} spend in 90 days` })),
    ...chans.map((c) => ({ dim: "salesChannel", key: c.key, label: c.name, extra: c.included ? "in the top bar's default" : undefined })),
    ...mkt.map((m) => ({ dim: "marketingChannel", key: m.channel, label: valueLabel("marketingChannel", m.channel) })),
    ...DIMS.flatMap((d) => fixedValues(d.key).map((key) => ({ dim: d.key, key, label: valueLabel(d.key, key) }))),
  ];
}
const prismaIn = (ch: string[]) => Prisma.sql`AND o."channelKey" IN (${Prisma.join(ch)})`;
const prismaNone = () => Prisma.sql`AND false`;

function catalogText() {
  // Many numbers allow the same breakdowns: each set is listed once and named by a letter.
  const sets = new Map<string, string>();
  const setOf = (k: string) => { const l = dimsFor(k).join(", "); if (!l) return "time only"; if (!sets.has(l)) sets.set(l, `SET ${sets.size + 1}`); return sets.get(l)!; };
  const m = METRICS.map((x) => `${x.key} | ${x.label} | ${x.group} | ${x.fmt} | breakdowns: ${setOf(x.key)} | ${whatIs(x.key)}`).join("\n");
  const d = DIMS.map((x) => `${x.key} | ${x.label} | ${x.what}`).join("\n");
  const g = GRAINS.map((x) => `${x.key} | ${x.label}`).join("\n");
  const t = TEMPLATES.map((x) => `${x.key} | ${x.name} | ${x.desc}`).join("\n");
  return `NUMBERS (key | label | group | format | breakdowns it allows | what it is)\n${m}\n\nBREAKDOWN SETS\n${[...sets].map(([l, n]) => `${n}: ${l}`).join("\n")}\n\nBREAKDOWNS (key | label | what it is)\n${d}\n\nTIME (key | label)\n${g}\n\nTEMPLATES (key | name | what's in it)\n${t}`;
}

const SYSTEM = `You set up charts in the custom report builder of Syruvia's analytics dashboard (a Shopify store selling flavored syrups, sugar free and regular, bundles and pumps). You never answer questions with numbers yourself: you only choose what the chart shows, and the dashboard works out the numbers.

Rules:
- Use only number keys, breakdown keys, time keys and value keys that are listed. Never invent a key or a product.
- A number can only be split, put across the bottom or filtered by a breakdown it allows (listed per number). If the person asks for something that isn't possible, do the nearest thing that is and say so in steps.
- Breakdowns with no listed values take text: referrer and utmSource like "facebook.com", landingPage and page like "/products/vanilla", state like "Texas", country as two letters like "US", city like "Dallas, Texas", discountCode in capitals.
- Up to 6 numbers per chart. Numbers in different formats (money and %) work best as chart "combo".
- "Together", "combined", "all of them added up" = combined true. "Apart", "each", "compare them" = split by that breakdown.
- Several named products: filter product to them AND split by product (one line each). Add combined when they say together/combined/total.
- When a name could be several values (e.g. "vanilla" matches 3 products), don't guess: put the clearly matching ones in the filter and add an ask item with the choices. When they say "4 products" without names, filter to the 4 best sellers and add an ask item offering the 8 best sellers (multi) so they can change it.
- Time across the bottom by default for trends (line). Rankings (best sellers, worst campaigns) = bars or table with the breakdown across the bottom. "Which ... lost money / worst" = table with sortAsc true, ROAS or profit.
- Only set dates when the person names dates ("last 7 days" = 7d, "this month" = mtd, "yesterday", "this year" = ytd; an explicit range = custom with from/to as YYYY-MM-DD). Only set compare_with when they ask.
- A whole report ("Monday morning report", "weekly review", "ads report") = action template with the closest template key.
- On a report page, "make everything weekly" / "compare everything with last year" = action every_chart.
- Steps: short, plain, for a busy store owner. Name what you used ("Net sales of 4 products: A, B, C, D, one line each plus a combined line").
- Title: short and plain, like "Net sales: 4 products by day".`;

/** Ask Claude to set up a chart. `current` is the chart being edited, if any. */
export async function interpret(input: { text: string; current: Spec | null; where: "builder" | "report" | "reports"; range: Range; channels: string[] }): Promise<{ out: AiOut; spec: Spec | null; problems: string[]; usage: { input: number; output: number } }> {
  const client = await chatClient();
  const list = await names(input.range, input.channels);
  const values = list.map((v) => `${v.dim} | ${v.key} | ${v.label}${v.extra ? ` | ${v.extra}` : ""}`).join("\n");
  const user = `Today is ${todayKey()} (store time). The page shows ${input.range.from} to ${input.range.to}.
Asked from: ${input.where === "builder" ? "the chart builder (change or build this one chart)" : input.where === "report" ? "a report page (add a chart, or change every chart)" : "the Reports list (start a new report)"}.
${input.current?.q.metrics.length ? `Current chart: ${JSON.stringify({ title: input.current.title, ...input.current.q, chart: input.current.chart, compare: input.current.compare })}` : "No chart yet."}

The person wrote: """${input.text.slice(0, 1000)}"""`;
  const ask = (extra: string) => withSchemaRetry(() => client.beta.messages.parse({
    model: MODEL, max_tokens: 6000,
    output_config: { effort: "low", format: betaZodOutputFormat(Out) },
    system: [{ type: "text", text: `${SYSTEM}\n\n${catalogText()}` }, { type: "text", text: `VALUES (breakdown | value key | name | note)\n${values}`, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user + extra }],
  }));
  let msg = await ask("");
  let usage = { input: msg.usage.input_tokens, output: msg.usage.output_tokens };
  if (unusable(msg) || !msg.parsed_output) throw new Error("The AI couldn't set that up. Try saying it another way.");
  let out = msg.parsed_output;
  let checked = check(out, list);
  if (checked.problems.length) {
    // One more try, told what didn't fit.
    msg = await ask(`\n\nYour last answer didn't fit the catalog: ${checked.problems.join(" ")} Fix it using only listed keys.`);
    usage = { input: usage.input + msg.usage.input_tokens, output: usage.output + msg.usage.output_tokens };
    if (!unusable(msg) && msg.parsed_output) { out = msg.parsed_output; checked = check(out, list); }
  }
  return { out, spec: checked.spec, problems: checked.problems, usage };
}

/** Keep only listed values, and check the chart against the catalog. */
function check(out: AiOut, list: Names): { spec: Spec | null; problems: string[] } {
  const known = new Map(list.map((v) => [`${v.dim}|${v.key}`, v.label]));
  const listed = new Set(list.map((v) => v.dim)); // a breakdown with no listed values (referrer, city, page...) takes any text
  const keep = (dim: string, k: string) => !listed.has(dim) || known.has(`${dim}|${k}`);
  out.ask = out.ask.map((a) => ({ ...a, options: a.options.filter((o) => keep(a.dim, o.key)).map((o) => ({ key: o.key, label: known.get(`${a.dim}|${o.key}`) ?? o.label })) })).filter((a) => a.options.length > 0);
  if (out.action !== "chart" || !out.chart) {
    if (out.action === "template" && !TEMPLATES.some((t) => t.key === out.template)) return { spec: null, problems: ["That template key isn't listed."] };
    return { spec: null, problems: [] };
  }
  const c = out.chart;
  const filters = c.filters.map((f) => {
    const vals = f.values.map((v, i) => ({ v, l: f.labels[i] })).filter((x) => keep(f.dim, x.v));
    return { dim: f.dim, values: vals.map((x) => x.v), labels: vals.map((x) => known.get(`${f.dim}|${x.v}`) ?? x.l ?? x.v) };
  }).filter((f) => f.values.length || out.ask.some((a) => a.dim === f.dim));
  const draft = { title: c.title, q: { metrics: c.metrics.slice(0, 6), x: c.x, split: c.split, filters, topN: Math.max(0, Math.min(50, c.topN)), combined: c.combined }, chart: c.chart, compare: c.compare, totals: true, ...(c.sortAsc ? { sortAsc: true } : {}) };
  const p = ChartSpec.safeParse(draft);
  if (!p.success) return { spec: null, problems: p.error.issues.map((i) => i.message) };
  const spec = p.data;
  const chk = checkSpec(toEngine(spec));
  if (!chk.ok) return { spec: null, problems: chk.problems };
  if (!spec.title) spec.title = autoTitle(spec);
  return { spec, problems: [] };
}

export const rangeFor = (d: AiOut["dates"]): { preset: string; from?: string; to?: string } | null => {
  if (!d) return null;
  if (d.preset === "custom" && d.from && d.to && /^\d{4}-\d{2}-\d{2}$/.test(d.from) && /^\d{4}-\d{2}-\d{2}$/.test(d.to)) return { preset: "custom", from: d.from, to: d.to };
  if (d.preset === "custom") return null;
  presetRange(d.preset); // throws on a bad preset
  return { preset: d.preset };
};
