// The custom reports engine: turns a checked report description (spec.ts) into read-only database queries built
// only from the catalog's own SQL pieces (no typed SQL, every value a bound parameter), then works the numbers out
// the same way the rest of the dashboard does. The builder, the AI, Home blocks, share links and emails all use it.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { HUMAN } from "../site/common";
import { addDayKey, eachDay, STORE_TZ, utcBounds, type Range } from "../tz";
import { adWeight, dayCut, dayWeight } from "../day-cut";
import { AREA_GRAINS, DIM, GRAINS, METRIC, plan, areaOf, atomOf, type Area, type Fmt, type Grain } from "./catalog";
import { checkSpec, specDims, type ReportSpec } from "./spec";

export type Ctx = { range: Range; compare?: Range | null; channels: string[] };
type Vals = Record<string, number | null>;
export type Series = { key: string; label: string; kind: "value" | "others" | "combined" | "all" };
export type Point = { x: string; label: string; values: Record<string, Vals> };
export type Result = {
  metrics: { key: string; label: string; fmt: Fmt; good: "up" | "down" | "neutral" }[];
  across: { kind: "time"; grain: Grain } | { kind: "dim"; key: string; label: string } | null;
  split: { key: string; label: string } | null;
  series: Series[];
  points: Point[];
  totals: Record<string, Vals>;
  compare: { points: Point[]; totals: Record<string, Vals> } | null;
  notes: string[];
};

// ------------------------------------------------------------------ areas (the only SQL the engine runs)

// The store time zone goes into the SQL text (not a parameter) so a time bucket reads the same in SELECT and
// GROUP BY; it comes from the server's settings, never from a report, and is checked before use.
const TZ = /^[A-Za-z0-9_+\-/]+$/.test(STORE_TZ) ? STORE_TZ : "America/New_York";

/** A product's name, with its handle after a \x01 so two products with the same name can be told apart. */
export const PRODUCT_LABEL = Prisma.sql`COALESCE(MAX(p.title), MAX(l.title)) || COALESCE(E'\x01' || MAX(p.handle), '')`;

type Key = { key: Prisma.Sql; label?: Prisma.Sql };
type AreaSql = {
  from: (c: Built) => Prisma.Sql;
  where: (c: Built) => Prisma.Sql;
  time: Prisma.Sql; date?: boolean;
  atoms: (c: Built) => Record<string, Prisma.Sql>;
  dims: Record<string, Key>;
};
type Built = { range: Range; b: { gte: Date; lt: Date }; channels: string[]; spec: ReportSpec; cut: Awaited<ReturnType<typeof dayCut>> };

const chan = (c: Built) => (c.channels.length ? Prisma.sql`AND o."channelKey" IN (${Prisma.join(c.channels)})` : Prisma.sql`AND false`);
const storeDims: Record<string, Key> = {
  salesChannel: { key: Prisma.sql`o."channelKey"`, label: Prisma.sql`MAX(o."channelName")` },
  customerType: { key: Prisma.sql`(CASE WHEN o."isFirstOrder" THEN 'new' ELSE 'returning' END)` },
};
const campaignKey = (a: string) => Prisma.raw(`(${a}.platform || ':' || COALESCE(${a}."campaignId", ''))`);

const AREAS: Record<Area, AreaSql> = {
  sales: {
    from: () => Prisma.sql`"SaleEntry" e JOIN "Order" o ON o.id = e."orderId"`,
    where: (c) => Prisma.sql`NOT o.test AND e."happenedAt" >= ${c.b.gte} AND e."happenedAt" < ${c.b.lt} ${chan(c)}`,
    time: Prisma.sql`e."happenedAt"`,
    atoms: () => {
      const net = Prisma.sql`(e.gross - e.discounts - e.returns)`;
      return {
        net: Prisma.sql`SUM(${net})`, gross: Prisma.sql`SUM(e.gross)`, discounts: Prisma.sql`SUM(e.discounts)`, returns: Prisma.sql`SUM(e.returns)`,
        shipping: Prisma.sql`SUM(e.shipping)`, taxes: Prisma.sql`SUM(e.taxes)`, total: Prisma.sql`SUM(${net} + e.shipping + e.taxes + e.other)`,
        units: Prisma.sql`SUM(e.units)`, orders: Prisma.sql`COUNT(*) FILTER (WHERE e.counted)`,
        newNet: Prisma.sql`SUM(${net}) FILTER (WHERE o."isFirstOrder")`, retNet: Prisma.sql`SUM(${net}) FILTER (WHERE NOT o."isFirstOrder")`,
      };
    },
    dims: storeDims,
  },
  // Shopify's per-product sales lines: what the Products page is built from (a return counts on the refund day).
  lines: {
    from: () => Prisma.sql`"SaleLine" s JOIN "OrderLine" l ON l.id = s."lineId" JOIN "Order" o ON o.id = s."orderId" LEFT JOIN "Product" p ON p.id = l."productId"`,
    where: (c) => Prisma.sql`NOT o.test AND s."happenedAt" >= ${c.b.gte} AND s."happenedAt" < ${c.b.lt} ${chan(c)}`,
    time: Prisma.sql`s."happenedAt"`,
    atoms: () => {
      const net = Prisma.sql`(s.gross - s.discounts - s.returns)`;
      return {
        net: Prisma.sql`SUM(${net})`, gross: Prisma.sql`SUM(s.gross)`, discounts: Prisma.sql`SUM(s.discounts)`, returns: Prisma.sql`SUM(s.returns)`,
        units: Prisma.sql`SUM(s.quantity)`, orders: Prisma.sql`COUNT(DISTINCT o.id) FILTER (WHERE s.kind = 'order' AND s.quantity > 0)`,
        newNet: Prisma.sql`SUM(${net}) FILTER (WHERE o."isFirstOrder")`, retNet: Prisma.sql`SUM(${net}) FILTER (WHERE NOT o."isFirstOrder")`,
      };
    },
    dims: { ...storeDims, product: { key: Prisma.sql`COALESCE(l."productId", lower(l.sku), l.title)`, label: PRODUCT_LABEL } },
  },
  // Costs and customers, from the orders placed in the period (a cancelled order carries no cost), as on Summary.
  orders: {
    from: () => Prisma.sql`"Order" o LEFT JOIN "ShippingAdjustment" a ON a."orderId" = o.id`,
    where: (c) => Prisma.sql`NOT o.test AND o."processedAt" >= ${c.b.gte} AND o."processedAt" < ${c.b.lt} ${chan(c)}`,
    time: Prisma.sql`o."processedAt"`,
    atoms: () => {
      const live = Prisma.sql`FILTER (WHERE o."cancelledAt" IS NULL)`;
      return {
        paidOrders: Prisma.sql`COUNT(*) FILTER (WHERE o."totalSales" > 0)`, cogs: Prisma.sql`SUM(o.cogs) ${live}`,
        shippingCost: Prisma.sql`SUM(COALESCE(o."shippingCost", 0) + COALESCE(a.amount, 0)) ${live}`,
        paymentFees: Prisma.sql`SUM(o."paymentFees") ${live}`, channelFees: Prisma.sql`SUM(o."channelFees") ${live}`,
        newCustomers: Prisma.sql`COUNT(DISTINCT o."customerId") FILTER (WHERE o."isFirstOrder")`,
        returningCustomers: Prisma.sql`COUNT(DISTINCT o."customerId") FILTER (WHERE NOT o."isFirstOrder")`,
      };
    },
    dims: storeDims,
  },
  // Ad platforms' daily rows plus other marketing spend, with today's part-day cut the same as the Summary page.
  ads: {
    from: (c) => Prisma.sql`(
      SELECT s.date, s.platform, s."campaignId", s.spend * ${adWeight(c.cut, "s")} spend, s.impressions * ${adWeight(c.cut, "s")} impressions,
             s.clicks * ${adWeight(c.cut, "s")} clicks, s."platValue" * ${adWeight(c.cut, "s")} "platValue"
        FROM "AdStatDaily" s WHERE s.date >= ${new Date(c.range.from)}::date AND s.date <= ${new Date(c.range.to)}::date
      UNION ALL
      SELECT m.date, 'manual:' || m.channel, NULL, m.amount * ${dayWeight(c.cut, "m")}, 0, 0, 0
        FROM "ManualSpend" m WHERE m.date >= ${new Date(c.range.from)}::date AND m.date <= ${new Date(c.range.to)}::date
    ) ad LEFT JOIN "AdEntity" ce ON ce.id = ad.platform || ':campaign:' || ad."campaignId"`,
    where: () => Prisma.sql`true`,
    time: Prisma.sql`ad.date`, date: true,
    atoms: () => ({ spend: Prisma.sql`SUM(ad.spend)`, impressions: Prisma.sql`SUM(ad.impressions)`, clicks: Prisma.sql`SUM(ad.clicks)`, platValue: Prisma.sql`SUM(ad."platValue")` }),
    dims: {
      platform: { key: Prisma.sql`ad.platform` },
      campaign: { key: campaignKey("ad"), label: Prisma.sql`MAX(ce.name)` },
    },
  },
  // Our own credit for each order (the picked model and window), dated by the order, as on the Attribution page.
  credit: {
    from: () => Prisma.sql`"AttributionCredit" c JOIN "Order" o ON o.id = c."orderId" LEFT JOIN "AdEntity" ce ON ce.id = c.platform || ':campaign:' || c."campaignId"`,
    where: (c) => Prisma.sql`c.model = ${c.spec.credit.model} AND c.window = ${c.spec.credit.window} AND o."cancelledAt" IS NULL
      AND o."processedAt" >= ${c.b.gte} AND o."processedAt" < ${c.b.lt} ${chan(c)}`,
    time: Prisma.sql`o."processedAt"`,
    atoms: () => ({ revenue: Prisma.sql`SUM(c.revenue)`, orders: Prisma.sql`SUM(c.weight)`, profit: Prisma.sql`SUM(c.profit)` }),
    dims: {
      ...storeDims,
      marketingChannel: { key: Prisma.sql`c.channel` },
      platform: { key: Prisma.sql`COALESCE(c.platform, '')` },
      campaign: { key: campaignKey("c"), label: Prisma.sql`MAX(ce.name)` },
    },
  },
  // Visits by people (bots and the team's own visits left out), as on the Website pages.
  web: {
    from: () => Prisma.sql`"WebSession" s JOIN "Visitor" v ON v.id = s."visitorId"`,
    where: (c) => Prisma.sql`${HUMAN} AND s."startedAt" >= ${c.b.gte} AND s."startedAt" < ${c.b.lt}`,
    time: Prisma.sql`s."startedAt"`,
    atoms: (c) => ({
      sessions: Prisma.sql`COUNT(*)`, visitors: Prisma.sql`COUNT(DISTINCT s."visitorId")`,
      newVisitors: Prisma.sql`COUNT(DISTINCT s."visitorId") FILTER (WHERE v."firstSeen" >= ${c.b.gte})`,
      buyers: Prisma.sql`COUNT(DISTINCT s."visitorId") FILTER (WHERE s."orderId" IS NOT NULL)`,
      purchaseSessions: Prisma.sql`COUNT(*) FILTER (WHERE s."orderId" IS NOT NULL)`,
      atcSessions: Prisma.sql`COUNT(*) FILTER (WHERE s."maxStep" >= 4)`, checkoutSessions: Prisma.sql`COUNT(*) FILTER (WHERE s."maxStep" >= 6)`,
      bounces: Prisma.sql`COUNT(*) FILTER (WHERE s.pageviews <= 1 AND s."engagedMs" < 10000)`,
      pageviews: Prisma.sql`SUM(s.pageviews)`, engagedMs: Prisma.sql`SUM(s."engagedMs")`,
    }),
    dims: {
      trafficSource: { key: Prisma.sql`s.channel` },
      device: { key: Prisma.sql`COALESCE(s.device, 'unknown')` },
      landingPage: { key: Prisma.sql`COALESCE(NULLIF(split_part(s."landingPage", '?', 1), ''), '(none)')` },
      country: { key: Prisma.sql`COALESCE(s.country, 'unknown')` },
    },
  },
};

const PATTERN: Record<Grain, string> = { day: "YYYY-MM-DD", week: "YYYY-MM-DD", month: "YYYY-MM", hour: "HH24", weekday: "ID" };

function timeKey(area: AreaSql, grain: Grain): Prisma.Sql {
  const local = area.date ? Prisma.sql`(${area.time})::timestamp` : Prisma.sql`((${area.time} AT TIME ZONE 'UTC') AT TIME ZONE ${Prisma.raw(`'${TZ}'`)})`;
  const v = grain === "week" ? Prisma.sql`date_trunc('week', ${local})` : local;
  return Prisma.sql`to_char(${v}, ${Prisma.raw(`'${PATTERN[grain]}'`)})`;
}

// ------------------------------------------------------------------ running

/** Run one query read-only with a time limit, so a heavy report is stopped instead of holding the database. */
async function readOnly(sql: Prisma.Sql): Promise<Record<string, unknown>[]> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = 20000");
    return tx.$queryRaw<Record<string, unknown>[]>(sql);
  }, { timeout: 25_000, maxWait: 15_000 });
}

const num = (v: unknown) => (v == null ? 0 : Number(v));
const ALL = "*";
type Rows = Map<string, Record<string, number>>; // "x|split" (ALL for a total) -> atoms
type Labels = { x: Map<string, string>; split: Map<string, string> };

/** One area's atoms, grouped by bottom axis and split, with subtotals for each and a grand total in the same pass. */
async function runArea(area: Area, atoms: string[], c: Built, xk: Key | null, sk: Key | null): Promise<{ rows: Rows; labels: Labels }> {
  const A = AREAS[area];
  const all = A.atoms(c);
  const sel = atoms.map((a) => Prisma.sql`COALESCE(${all[a]}, 0)::float8 AS ${Prisma.raw(`"${a}"`)}`);
  const filters = c.spec.filters.map((f) => {
    const d = A.dims[f.dim];
    return f.exclude ? Prisma.sql`AND ${d.key} NOT IN (${Prisma.join(f.values)})` : Prisma.sql`AND ${d.key} IN (${Prisma.join(f.values)})`;
  });
  const keys = [xk, sk];
  const cols = keys.flatMap((k, i) => (k ? [
    Prisma.sql`${k.key} AS ${Prisma.raw(`k${i}`)}`, Prisma.sql`GROUPING(${k.key}) AS ${Prisma.raw(`g${i}`)}`,
    ...(k.label ? [Prisma.sql`${k.label} AS ${Prisma.raw(`l${i}`)}`] : []),
  ] : []));
  const present = keys.filter((k): k is Key => !!k).map((k) => k.key);
  // Every combination of the keys: (x, split), (x), (split) and () — the last ones give subtotals and totals.
  const sets = present.length === 2 ? Prisma.sql`GROUPING SETS ((${present[0]}, ${present[1]}), (${present[0]}), (${present[1]}), ())`
    : present.length === 1 ? Prisma.sql`GROUPING SETS ((${present[0]}), ())` : null;
  const sql = Prisma.sql`SELECT ${Prisma.join([...cols, ...sel])} FROM ${A.from(c)} WHERE ${A.where(c)} ${filters.length ? Prisma.join(filters, " ") : Prisma.empty} ${sets ? Prisma.sql`GROUP BY ${sets}` : Prisma.empty}`;
  const out = await readOnly(sql);
  const rows: Rows = new Map(), labels: Labels = { x: new Map(), split: new Map() };
  for (const r of out) {
    const x = xk && !num(r.g0) ? String(r.k0 ?? "") : ALL;
    const s = sk && !num(r.g1) ? String(r.k1 ?? "") : ALL;
    const v: Record<string, number> = {};
    for (const a of atoms) v[a] = num(r[a]);
    rows.set(`${x}|${s}`, v);
    if (x !== ALL && r.l0 != null) labels.x.set(x, String(r.l0));
    if (s !== ALL && r.l1 != null) labels.split.set(s, String(r.l1));
  }
  return { rows, labels };
}

const VALUE_LABEL: Record<string, Record<string, string>> = {
  customerType: { new: "New customers", returning: "Returning customers" },
  device: { mobile: "Phone", desktop: "Computer", tablet: "Tablet", unknown: "Unknown" },
};
const WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function timeKeys(r: Range, g: Grain): string[] {
  const days = eachDay(r.from, r.to);
  if (g === "day") return days;
  if (g === "hour") return Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
  if (g === "weekday") return ["1", "2", "3", "4", "5", "6", "7"];
  const s = new Set<string>();
  for (const d of days) {
    if (g === "month") s.add(d.slice(0, 7));
    else { const wd = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; s.add(addDayKey(d, -wd)); }
  }
  return [...s];
}

function timeLabel(k: string, g: Grain): string {
  if (g === "hour") { const h = Number(k); return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`; }
  if (g === "weekday") return WEEKDAYS[Number(k)] ?? k;
  const d = new Date(`${g === "month" ? `${k}-01` : k}T00:00:00Z`);
  return g === "month" ? d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })
    : `${g === "week" ? "Week of " : ""}${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
}

type Plan = { metric: string; parts: Record<string, string> }[];

async function runOnce(spec: ReportSpec, plans: Plan, range: Range, channels: string[]) {
  const c: Built = { range, b: utcBounds(range), channels, spec, cut: await dayCut(range) };
  const need = new Map<Area, Set<string>>();
  for (const p of plans) for (const alt of Object.values(p.parts)) {
    const a = areaOf(alt);
    if (!need.has(a)) need.set(a, new Set());
    need.get(a)!.add(atomOf(alt));
  }
  const grain = spec.across && "time" in spec.across ? spec.across.time : null;
  const xDim = spec.across && "dim" in spec.across ? spec.across.dim : null;
  const runs = await Promise.all([...need].map(async ([area, atoms]) => {
    const A = AREAS[area];
    const xk: Key | null = grain ? { key: timeKey(A, grain) } : xDim ? A.dims[xDim] : null;
    const sk: Key | null = spec.split ? A.dims[spec.split] : null;
    return [area, await runArea(area, [...atoms], c, xk, sk)] as const;
  }));
  return new Map(runs);
}

type AreaRuns = Awaited<ReturnType<typeof runOnce>>;

function value(plan: Plan[number], runs: AreaRuns, x: string, s: string | string[]): number | null {
  const p: Record<string, number> = {};
  for (const [name, alt] of Object.entries(plan.parts)) {
    const rows = runs.get(areaOf(alt))!.rows;
    const atom = atomOf(alt);
    p[name] = (Array.isArray(s) ? s : [s]).reduce((t, k) => t + (rows.get(`${x}|${k}`)?.[atom] ?? 0), 0);
  }
  const v = METRIC.get(plan.metric)!.calc(p);
  return v == null || !Number.isFinite(v) ? null : v;
}

/** Run a report. Throws with plain-language problems when the spec doesn't fit the catalog. */
export async function runReport(input: unknown, ctx: Ctx): Promise<Result> {
  const chk = checkSpec(input);
  if (!chk.ok) throw new ReportError(chk.problems);
  const spec = chk.spec;
  const grain = spec.across && "time" in spec.across ? spec.across.time : undefined;
  const plans: Plan = spec.metrics.map((m) => {
    const p = plan(m, specDims(spec), grain);
    if (!p.ok) throw new ReportError([p.why]);
    return { metric: m, parts: p.parts };
  });
  const [runs, prev] = await Promise.all([
    runOnce(spec, plans, ctx.range, ctx.channels),
    ctx.compare ? runOnce(spec, plans, ctx.compare, ctx.channels) : Promise.resolve(null),
  ]);
  const notes: string[] = [];
  const lead = plans[0];

  // Split values: biggest first by the first number's total, then "Others" for the rest.
  const labelOf = (dim: string, k: string, from: "x" | "split") => {
    for (const r of runs.values()) { const l = r.labels[from].get(k); if (l) return l; }
    return VALUE_LABEL[dim]?.[k] ?? (k === "" ? "(none)" : k);
  };
  let series: Series[] = [{ key: ALL, label: "All", kind: "all" }];
  let othersKeys: string[] = [];
  if (spec.split) {
    const keys = new Set<string>();
    for (const r of runs.values()) for (const k of r.rows.keys()) { const [x, s] = k.split("|"); if (x === ALL && s !== ALL) keys.add(s); }
    const ranked = [...keys].sort((a, b) => (value(lead, runs, ALL, b) ?? -Infinity) - (value(lead, runs, ALL, a) ?? -Infinity) || a.localeCompare(b));
    const kept = ranked.slice(0, spec.top);
    othersKeys = ranked.slice(spec.top);
    series = distinct(kept.map((k) => ({ key: k, label: labelOf(spec.split!, k, "split"), kind: "value" as const })));
    if (othersKeys.length) {
      series.push({ key: "__others", label: `Others (${othersKeys.length})`, kind: "others" });
      if (spec.metrics.some((m) => METRIC.get(m)!.distinct)) notes.push("Others adds up people or visits from several groups, so someone in two groups is counted twice there.");
    }
    if (spec.combined) series.push({ key: "__combined", label: "Combined", kind: "combined" });
  }

  // Bottom axis: every time bucket in the range, or the breakdown's values, biggest first (up to 50).
  let xs: string[] = [ALL];
  if (grain) xs = timeKeys(ctx.range, grain);
  else if (spec.across && "dim" in spec.across) {
    const keys = new Set<string>();
    for (const r of runs.values()) for (const k of r.rows.keys()) { const [x, s] = k.split("|"); if (x !== ALL && s === ALL) keys.add(x); }
    const ranked = [...keys].sort((a, b) => (value(lead, runs, b, ALL) ?? -Infinity) - (value(lead, runs, a, ALL) ?? -Infinity) || a.localeCompare(b));
    if (ranked.length > 50) notes.push(`Showing the top 50 of ${ranked.length}.`);
    xs = ranked.slice(0, 50);
  }

  const valuesAt = (r: AreaRuns, x: string): Record<string, Vals> => {
    const out: Record<string, Vals> = {};
    for (const s of series) {
      const keys = s.kind === "others" ? othersKeys : s.kind === "combined" || s.kind === "all" ? ALL : s.key;
      out[s.key] = Object.fromEntries(plans.map((p) => [p.metric, value(p, r, x, keys)]));
    }
    return out;
  };
  const xLabel = (x: string) => (grain ? timeLabel(x, grain) : spec.across && "dim" in spec.across ? labelOf(spec.across.dim, x, "x") : "Total");
  const xLabels = grain ? null : new Map(distinct(xs.map((x) => ({ key: x, label: xLabel(x) }))).map((d) => [d.key, d.label]));
  const points = xs.map((x) => ({ x, label: xLabels?.get(x) ?? xLabel(x), values: valuesAt(runs, x) }));
  const totals = valuesAt(runs, ALL);

  let compare: Result["compare"] = null;
  if (prev && ctx.compare) {
    // Time buckets line up by position (day 1 with day 1); breakdown values by name.
    const pxs = grain ? timeKeys(ctx.compare, grain) : xs;
    compare = { points: xs.map((x, i) => ({ x: pxs[i] ?? x, label: grain && pxs[i] ? timeLabel(pxs[i], grain) : xLabels?.get(x) ?? xLabel(x), values: valuesAt(prev, pxs[i] ?? "\u0000") })), totals: valuesAt(prev, ALL) };
  }

  const across: Result["across"] = grain ? { kind: "time", grain } : spec.across && "dim" in spec.across ? { kind: "dim", key: spec.across.dim, label: DIM.get(spec.across.dim)!.label } : null;
  return {
    metrics: spec.metrics.map((k) => { const m = METRIC.get(k)!; return { key: k, label: m.label, fmt: m.fmt, good: m.good }; }),
    across, split: spec.split ? { key: spec.split, label: DIM.get(spec.split)!.label } : null,
    series, points, totals, compare, notes,
  };
}

/** Values of a breakdown in the range, biggest first, for filter pickers (search matches the name or key). */
/** Two different things with the same name (four products all called "Pick your flavors") get told apart by their
 *  handle ("custom pack sugar free 6 pk"), else the end of their id, so no two lines, rows or choices read the same. */
export function distinct<T extends { key: string; label: string }>(items: T[]): T[] {
  const split = (l: string) => { const i = l.indexOf("\x01"); return i < 0 ? [l, ""] : [l.slice(0, i), l.slice(i + 1)]; };
  const n = new Map<string, number>();
  for (const it of items) { const [name] = split(it.label); n.set(name, (n.get(name) ?? 0) + 1); }
  return items.map((it) => {
    const [name, handle] = split(it.label);
    if ((n.get(name) ?? 0) < 2) return name === it.label ? it : { ...it, label: name };
    const tail = it.key.replace(/^gid:\/\/shopify\/\w+\//, "");
    const hint = handle ? handle.replace(/[-_]+/g, " ").trim() : /^\d{6,}$/.test(tail) ? `#${tail.slice(-4)}` : tail.slice(0, 24);
    return { ...it, label: `${name} (${hint})` };
  });
}

export async function dimValues(dim: string, ctx: Ctx, search = "", limit = 50): Promise<{ key: string; label: string }[]> {
  const d = DIM.get(dim);
  if (!d) throw new ReportError([`There is no breakdown called "${dim}".`]);
  const area = d.areas[0];
  const A = AREAS[area];
  const spec = checkSpec({ metrics: ["netSales"] });
  const c: Built = { range: ctx.range, b: utcBounds(ctx.range), channels: ctx.channels, spec: (spec as { spec: ReportSpec }).spec, cut: null };
  const k = A.dims[dim];
  const label = k.label ?? Prisma.sql`MAX(${k.key})`;
  const q = search.trim().slice(0, 100);
  const rows = await readOnly(Prisma.sql`
    SELECT ${k.key} AS key, ${label} AS label, COUNT(*) AS n FROM ${A.from(c)} WHERE ${A.where(c)}
     GROUP BY 1 ${q ? Prisma.sql`HAVING ${k.key} ILIKE ${`%${q}%`} OR ${label} ILIKE ${`%${q}%`}` : Prisma.empty}
     ORDER BY 3 DESC LIMIT ${Math.min(200, Math.max(1, limit))}`);
  return distinct(rows.map((r) => ({ key: String(r.key ?? ""), label: r.label != null ? String(r.label) : VALUE_LABEL[dim]?.[String(r.key)] ?? String(r.key ?? "(none)") })));
}

export class ReportError extends Error {
  constructor(public problems: string[]) { super(problems.join(" ")); }
}

/** Grains a list of numbers can use together (ad numbers have no hours). */
export const grainsFor = (metrics: string[]) =>
  GRAINS.filter((g) => metrics.every((m) => { const p = plan(m, [], g.key); return p.ok && Object.values(p.parts).every((a) => AREA_GRAINS[areaOf(a)].includes(g.key)); })).map((g) => g.key);

// ------------------------------------------------------------------ what's behind a point

export type Behind =
  | { kind: "orders"; total: number; rows: { id: string; name: string; at: string; total: number; isNew: boolean; channel: string }[] }
  | { kind: "visits"; total: number; rows: { id: string; at: string; landing: string | null; device: string | null; source: string; bought: boolean }[] }
  | { kind: "none"; why: string };

const tzLocal = (col: Prisma.Sql) => Prisma.sql`((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${Prisma.raw(`'${TZ}'`)})`;
function timeEq(col: Prisma.Sql, grain: Grain, x: string): Prisma.Sql {
  const local = tzLocal(col);
  const v = grain === "week" ? Prisma.sql`date_trunc('week', ${local})` : local;
  return Prisma.sql`AND to_char(${v}, ${Prisma.raw(`'${PATTERN[grain]}'`)}) = ${x}`;
}

/**
 * The orders (or visits) behind one point of a chart: same dates, channels and filters, narrowed to the clicked
 * time bucket or breakdown value and series. Shopper names are never included; the list links to each order page.
 */
export async function behind(input: unknown, ctx: Ctx, at: { x: string | null; split: string | null }): Promise<Behind> {
  const chk = checkSpec(input);
  if (!chk.ok) throw new ReportError(chk.problems);
  const spec = chk.spec;
  const grain = spec.across && "time" in spec.across ? spec.across.time : undefined;
  const p = plan(spec.metrics[0], specDims(spec), grain);
  if (!p.ok) throw new ReportError([p.why]);
  const area = areaOf(Object.values(p.parts)[0]);
  if (area === "ads") return { kind: "none", why: "Ad platforms send totals per day and campaign, not single orders. Credited sales and ROAS list the orders they credit." };
  // Conditions: filters, the clicked breakdown value and the clicked series.
  const conds: { dim: string; values: string[]; exclude?: boolean }[] = spec.filters.map((f) => ({ ...f }));
  if (at.x != null && spec.across && "dim" in spec.across) conds.push({ dim: spec.across.dim, values: [at.x] });
  if (at.split != null && spec.split && !at.split.startsWith("__")) conds.push({ dim: spec.split, values: [at.split] });
  const b = utcBounds(ctx.range);
  if (area === "web") {
    const W = AREAS.web;
    const where = conds.map((c) => { const k = W.dims[c.dim]?.key; return k ? (c.exclude ? Prisma.sql`AND ${k} NOT IN (${Prisma.join(c.values)})` : Prisma.sql`AND ${k} IN (${Prisma.join(c.values)})`) : Prisma.empty; });
    const t = grain && at.x != null ? timeEq(Prisma.sql`s."startedAt"`, grain, at.x) : Prisma.empty;
    const base = Prisma.sql`FROM "WebSession" s JOIN "Visitor" v ON v.id = s."visitorId" WHERE ${HUMAN} AND s."startedAt" >= ${b.gte} AND s."startedAt" < ${b.lt} ${t} ${where.length ? Prisma.join(where, " ") : Prisma.empty}`;
    const [rows, [cnt]] = await Promise.all([
      readOnly(Prisma.sql`SELECT s.id, s."startedAt" at, s."landingPage" landing, s.device, s.channel source, s."orderId" IS NOT NULL bought ${base} ORDER BY s."startedAt" DESC LIMIT 50`),
      readOnly(Prisma.sql`SELECT COUNT(*)::int n ${base}`),
    ]);
    return { kind: "visits", total: num(cnt?.n), rows: rows.map((r) => ({ id: String(r.id), at: new Date(r.at as Date).toISOString(), landing: (r.landing as string) ?? null, device: (r.device as string) ?? null, source: String(r.source ?? ""), bought: !!r.bought })) };
  }
  // Orders: placed in the range (for sales, returns may sit on another day), narrowed like the chart.
  const c: Built = { range: ctx.range, b, channels: ctx.channels, spec, cut: null };
  const where = conds.map((f) => {
    const vals = Prisma.join(f.values);
    const not = f.exclude ? Prisma.sql`NOT` : Prisma.empty;
    if (f.dim === "salesChannel") return Prisma.sql`AND ${not} (o."channelKey" IN (${vals}))`;
    if (f.dim === "customerType") return Prisma.sql`AND ${not} ((CASE WHEN o."isFirstOrder" THEN 'new' ELSE 'returning' END) IN (${vals}))`;
    if (f.dim === "product") return Prisma.sql`AND ${not} EXISTS (SELECT 1 FROM "OrderLine" l WHERE l."orderId" = o.id AND COALESCE(l."productId", lower(l.sku), l.title) IN (${vals}))`;
    const k = AREAS.credit.dims[f.dim]?.key;
    if (k) return Prisma.sql`AND ${not} EXISTS (SELECT 1 FROM "AttributionCredit" c LEFT JOIN "AdEntity" ce ON false WHERE c."orderId" = o.id AND c.model = ${spec.credit.model} AND c.window = ${spec.credit.window} AND ${k} IN (${vals}))`;
    return Prisma.empty;
  });
  const t = grain && at.x != null ? timeEq(Prisma.sql`o."processedAt"`, grain, at.x) : Prisma.empty;
  const base = Prisma.sql`FROM "Order" o WHERE NOT o.test AND o."processedAt" >= ${c.b.gte} AND o."processedAt" < ${c.b.lt} ${chan(c)} ${t} ${where.length ? Prisma.join(where, " ") : Prisma.empty}`;
  const [rows, [cnt]] = await Promise.all([
    readOnly(Prisma.sql`SELECT o.id, o.name, o."processedAt" at, o."totalSales" total, o."isFirstOrder" "isNew", o."channelName" channel ${base} ORDER BY o."processedAt" DESC LIMIT 50`),
    readOnly(Prisma.sql`SELECT COUNT(*)::int n ${base}`),
  ]);
  return { kind: "orders", total: num(cnt?.n), rows: rows.map((r) => ({ id: String(r.id), name: String(r.name), at: new Date(r.at as Date).toISOString(), total: num(r.total), isNew: !!r.isNew, channel: String(r.channel ?? "") })) };
}
