// The custom reports engine: turns a checked report description (spec.ts) into read-only database queries built
// only from the catalog's own SQL pieces (no typed SQL, every value a bound parameter), then works the numbers out
// the same way the rest of the dashboard does. The builder, the AI, Home blocks, share links and emails all use it.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { channelCredits } from "../marketing";
import { CHANNEL_PAGES } from "../marketing-links";
import { dailyExpenses, dailyStore, expenseTotal } from "../metrics";
import { cached } from "../timed";
import { addDayKey, eachDay, rangeKey, utcBounds, type Range } from "../tz";
import { dayCut } from "../day-cut";
import { AREAS, creditJoins, creditRows, TIED_DIMS, TZ, type AreaSql, type Built, type Key, type Tied } from "./areas";
import { BLANKS, hasLabels, valueLabel } from "./labels";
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
async function runArea(area: Exclude<Area, "expenses">, atoms: string[], c: Built, xk: Key | null, sk: Key | null): Promise<{ rows: Rows; labels: Labels }> {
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

const WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The bucket a store day falls in. */
function bucket(day: string, g: Grain): string {
  if (g === "month") return day.slice(0, 7);
  const wd = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return g === "week" ? addDayKey(day, -wd) : g === "weekday" ? String(wd + 1) : day;
}

function timeKeys(r: Range, g: Grain): string[] {
  const days = eachDay(r.from, r.to);
  if (g === "day") return days;
  if (g === "hour") return Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
  if (g === "weekday") return ["1", "2", "3", "4", "5", "6", "7"];
  return [...new Set(days.map((d) => bucket(d, g)))];
}

function timeLabel(k: string, g: Grain): string {
  if (g === "hour") { const h = Number(k); return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`; }
  if (g === "weekday") return WEEKDAYS[Number(k)] ?? k;
  const d = new Date(`${g === "month" ? `${k}-01` : k}T00:00:00Z`);
  return g === "month" ? d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })
    : `${g === "week" ? "Week of " : ""}${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
}

/** Overheads aren't rows in the database: they are rules (so much a month, a % of sales...), worked out day by day as on Home. */
async function runExpenses(c: Built, grain: Grain | null): Promise<{ rows: Rows; labels: Labels }> {
  const days = await dailyStore(c.range, c.channels);
  const [byDay, all] = await Promise.all([
    grain ? dailyExpenses(c.range, c.channels, days) : [],
    expenseTotal(c.range, c.channels, { netSales: days.reduce((t, d) => t + d.netSales, 0), orders: days.reduce((t, d) => t + d.orders, 0), units: days.reduce((t, d) => t + d.units, 0) }),
  ]);
  const rows: Rows = new Map([[`${ALL}|${ALL}`, { total: all.total }]]);
  byDay.forEach((v, i) => {
    const key = `${bucket(days[i].day, grain!)}|${ALL}`;
    rows.set(key, { total: (rows.get(key)?.total ?? 0) + v });
  });
  return { rows, labels: { x: new Map(), split: new Map() } };
}

/** Credit of each ad channel tied to its campaign, ad set and ad the way the Ads page ties it (kept for a minute). */
async function tiedCredit(range: Range, channels: string[], credit: ReportSpec["credit"]): Promise<NonNullable<Built["tied"]>> {
  const pages = CHANNEL_PAGES.filter((p) => p.channel.endsWith("_paid") && p.platform);
  const rows = await cached(`reports:tied:${rangeKey(range)}:${credit.model}:${credit.window}:${channels.join(",")}`, 60_000, async () => {
    const out: Tied[] = [];
    for (const p of pages) for (const r of (await channelCredits(p, { range, channels, model: credit.model, window: credit.window })).credits)
      out.push({ orderId: r.orderId, channel: p.channel, platform: p.platform!, campaignId: r.campaignId ?? r.campaignText, adsetId: r.adsetId, adId: r.adId, weight: r.weight, revenue: r.revenue, profit: r.profit, isNew: r.isNew });
    return out;
  });
  return { rows, channels: pages.map((p) => p.channel) };
}

type Plan = { metric: string; parts: Record<string, string> }[];

async function runOnce(spec: ReportSpec, plans: Plan, range: Range, channels: string[]) {
  const dims = new Set(specDims(spec));
  const c: Built = { range, b: utcBounds(range), channels, spec, cut: await dayCut(range), dims, tied: null };
  const need = new Map<Area, Set<string>>();
  for (const p of plans) for (const alt of Object.values(p.parts)) {
    const a = areaOf(alt);
    if (!need.has(a)) need.set(a, new Set());
    need.get(a)!.add(atomOf(alt));
  }
  const grain = spec.across && "time" in spec.across ? spec.across.time : null;
  const xDim = spec.across && "dim" in spec.across ? spec.across.dim : null;
  if (need.has("credit") && TIED_DIMS.some((d) => dims.has(d))) c.tied = await tiedCredit(range, channels, spec.credit);
  const runs = await Promise.all([...need].map(async ([area, atoms]) => {
    if (area === "expenses") return [area, await runExpenses(c, grain)] as const;
    const A = AREAS[area];
    const xk: Key | null = grain ? { key: timeKey(A, grain) } : xDim ? A.dims[xDim] : null;
    const sk: Key | null = spec.split ? A.dims[spec.split] : null;
    return [area, await runArea(area, [...atoms], c, xk, sk)] as const;
  }));
  return new Map<Area, Awaited<ReturnType<typeof runArea>>>(runs);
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
    return valueLabel(dim, k);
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
  const base: Omit<Built, "tied"> = { range: ctx.range, b: utcBounds(ctx.range), channels: ctx.channels, spec: (checkSpec({ metrics: ["netSales"] }) as { spec: ReportSpec }).spec, cut: null, dims: new Set([dim]) };
  // Read where the breakdown was first met: product from sales (not page views), referrer from visits.
  const area = d.areas[0] as Exclude<Area, "expenses">;
  const A = AREAS[area], c: Built = { ...base, tied: null };
  const k = A.dims[dim];
  const label = k.label ?? Prisma.sql`MAX(${k.key})`;
  const q = search.trim().slice(0, 100), named = hasLabels(dim), max = Math.min(200, Math.max(1, limit));
  const blanks = q ? BLANKS.filter((b) => valueLabel(dim, b).toLowerCase().includes(q.toLowerCase())) : [];
  // Values with a name of their own ("Phone" for mobile) are searched by that name, here; the rest in the database.
  const rows = await readOnly(Prisma.sql`
    SELECT ${k.key} AS key, ${label} AS label, COUNT(*) AS n FROM ${A.from(c)} WHERE ${A.where(c)}
     GROUP BY 1 ${q && !named ? Prisma.sql`HAVING ${k.key} ILIKE ${`%${q}%`} OR ${label} ILIKE ${`%${q}%`} ${blanks.length ? Prisma.sql`OR ${k.key} IN (${Prisma.join(blanks)})` : Prisma.empty}` : Prisma.empty}
     ORDER BY 3 DESC LIMIT ${q && named ? 2000 : max}`);
  const out = distinct(rows.map((r) => ({ key: String(r.key ?? ""), label: k.label && r.label != null ? String(r.label) : valueLabel(dim, String(r.key ?? "")) })));
  return q && named ? out.filter((v) => `${v.label} ${v.key}`.toLowerCase().includes(q.toLowerCase())).slice(0, max) : out;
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
  if (area === "email") return { kind: "none", why: "Email tools send totals per message and day, not single orders. Credited sales by marketing channel list the orders." };
  if (area === "expenses") return { kind: "none", why: "Overheads come from the Costs page, not from single orders." };
  // Conditions: filters, the clicked breakdown value and the clicked series.
  const conds: { dim: string; values: string[]; exclude?: boolean }[] = spec.filters.map((f) => ({ ...f }));
  if (at.x != null && spec.across && "dim" in spec.across) conds.push({ dim: spec.across.dim, values: [at.x] });
  if (at.split != null && spec.split && !at.split.startsWith("__")) conds.push({ dim: spec.split, values: [at.split] });
  const b = utcBounds(ctx.range), dims = new Set(conds.map((x) => x.dim));
  const c: Built = { range: ctx.range, b, channels: ctx.channels, spec, cut: null, dims, tied: null };
  const is = (key: Prisma.Sql, f: { values: string[]; exclude?: boolean }) => (f.exclude ? Prisma.sql`AND ${key} NOT IN (${Prisma.join(f.values)})` : Prisma.sql`AND ${key} IN (${Prisma.join(f.values)})`);
  if (!["sales", "lines", "orders", "credit"].includes(area)) {
    const W = AREAS[area];
    const where = conds.map((f) => is(W.dims[f.dim].key, f));
    const t = grain && at.x != null ? timeEq(W.time, grain, at.x) : Prisma.empty;
    const base = Prisma.sql`FROM ${W.from(c)} WHERE ${W.where(c)} ${t} ${where.length ? Prisma.join(where, " ") : Prisma.empty}`;
    const [rows, [cnt]] = await Promise.all([
      readOnly(Prisma.sql`SELECT s.id, MAX(s."startedAt") at, MAX(s."landingPage") landing, MAX(s.device) device, MAX(s.channel) source, BOOL_OR(s."orderId" IS NOT NULL) bought ${base} GROUP BY s.id ORDER BY 2 DESC LIMIT 50`),
      readOnly(Prisma.sql`SELECT COUNT(DISTINCT s.id)::int n ${base}`),
    ]);
    return { kind: "visits", total: num(cnt?.n), rows: rows.map((r) => ({ id: String(r.id), at: new Date(r.at as Date).toISOString(), landing: (r.landing as string) ?? null, device: (r.device as string) ?? null, source: String(r.source ?? ""), bought: !!r.bought })) };
  }
  // Orders: placed in the range (for sales, returns may sit on another day), narrowed like the chart.
  if (TIED_DIMS.some((d) => dims.has(d))) c.tied = await tiedCredit(ctx.range, ctx.channels, spec.credit);
  const O = AREAS.orders;
  const where = conds.map((f) => {
    if (O.dims[f.dim]) return is(O.dims[f.dim].key, f);
    const not = f.exclude ? Prisma.sql`NOT` : Prisma.empty, vals = Prisma.join(f.values);
    if (AREAS.lines.dims[f.dim]) return Prisma.sql`AND ${not} EXISTS (SELECT 1 FROM "OrderLine" l LEFT JOIN "Product" p ON p.id = l."productId" WHERE l."orderId" = o.id AND ${AREAS.lines.dims[f.dim].key} IN (${vals}))`;
    return Prisma.sql`AND ${not} EXISTS (SELECT 1 FROM ${creditRows(c)} c ${creditJoins(c)} WHERE c."orderId" = o.id AND ${AREAS.credit.dims[f.dim].key} IN (${vals}))`;
  });
  const t = grain && at.x != null ? timeEq(Prisma.sql`o."processedAt"`, grain, at.x) : Prisma.empty;
  const base = Prisma.sql`FROM ${O.from(c)} WHERE ${O.where(c)} ${t} ${where.length ? Prisma.join(where, " ") : Prisma.empty}`;
  const [rows, [cnt]] = await Promise.all([
    readOnly(Prisma.sql`SELECT o.id, o.name, o."processedAt" at, o."totalSales" total, o."isFirstOrder" "isNew", o."channelName" channel ${base} ORDER BY o."processedAt" DESC LIMIT 50`),
    readOnly(Prisma.sql`SELECT COUNT(*)::int n ${base}`),
  ]);
  return { kind: "orders", total: num(cnt?.n), rows: rows.map((r) => ({ id: String(r.id), name: String(r.name), at: new Date(r.at as Date).toISOString(), total: num(r.total), isNew: !!r.isNew, channel: String(r.channel ?? "") })) };
}
