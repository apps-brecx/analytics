// Cutting a comparison period's last day at the same time of day (see sameTimeOfDay in tz.ts).
//
// Orders, visits, credit and costs carry their own time, so utcBounds cuts them exactly. Ad platforms, Klaviyo and
// spend from the Costs page only come by the day. Their last day is cut by how far into the day the ads had spent:
// Meta and Google report spend by hour (AdSpendHourly), so a platform's share of that day = its spend in the hours
// before the cut (the cut's own hour counted by the minutes gone) over its spend all day. Platforms with no hourly
// report and the other day-only figures use the share of the day that had gone by.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { addDayKey, startOfDayUtc, rangeKey, type Range } from "./tz";
import { shared } from "./timed";

export type DayCut = { day: string; share: number; ad: Record<string, number> };

const n = (v: unknown) => (v == null ? 0 : Number(v));

/** Share of each hour that comes before the cut: 1 for hours already over, the minutes gone for the cut's hour, then 0. */
export function hourShares(share: number): number[] {
  const at = share * 24;
  return Array.from({ length: 24 }, (_, h) => Math.max(0, Math.min(1, at - h)));
}

/** Share of a platform's day spent before the cut, from its hourly spend; null with no hourly spend that day. */
export function adShare(hourly: number[], share: number): number | null {
  const all = hourly.reduce((a, b) => a + b, 0);
  if (!(all > 0)) return null;
  const w = hourShares(share);
  return hourly.reduce((a, v, h) => a + v * w[h], 0) / all;
}

/** The cut on a range's last day, or null when the range has no cut. */
export function dayCut(r: Range): Promise<DayCut | null> {
  if (!r.until) return Promise.resolve(null);
  return shared(`daycut:${rangeKey(r)}`, async () => {
    const start = startOfDayUtc(r.to).getTime(), end = startOfDayUtc(addDayKey(r.to, 1)).getTime();
    const share = Math.max(0, Math.min(1, (new Date(r.until!).getTime() - start) / (end - start)));
    const rows = await prisma.adSpendHourly.groupBy({ by: ["platform", "hour"], where: { date: new Date(r.to) }, _sum: { spend: true } });
    const by = new Map<string, number[]>();
    for (const x of rows) {
      if (x.hour < 0 || x.hour > 23) continue;
      const a = by.get(x.platform) ?? Array(24).fill(0);
      a[x.hour] += n(x._sum.spend);
      by.set(x.platform, a);
    }
    const ad: Record<string, number> = {};
    for (const [p, hours] of by) { const s = adShare(hours, share); if (s != null) ad[p] = s; }
    return { day: r.to, share, ad };
  });
}

/** The share of a platform's last-day ad figures that falls before the cut. */
export const adPart = (c: DayCut, platform: string) => c.ad[platform] ?? c.share;

/** SQL weight for "AdStatDaily" rows (alias given): 1, or the platform's share on the cut day. */
export function adWeight(c: DayCut | null, alias = "s"): Prisma.Sql {
  if (!c) return Prisma.sql`1`;
  const a = Prisma.raw(`"${alias}"`);
  const cases = Object.entries(c.ad).map(([p, v]) => Prisma.sql`WHEN ${p} THEN ${v}::float8`);
  const inner = cases.length ? Prisma.sql`(CASE ${a}.platform ${Prisma.join(cases, " ")} ELSE ${c.share}::float8 END)` : Prisma.sql`${c.share}::float8`;
  return Prisma.sql`(CASE WHEN ${a}.date = ${new Date(c.day)}::date THEN ${inner} ELSE 1 END)`;
}

/** SQL weight for other day-only rows ("ManualSpend", "EmailStatDaily"): 1, or the share of the cut day gone by. */
export function dayWeight(c: DayCut | null, alias: string): Prisma.Sql {
  if (!c) return Prisma.sql`1`;
  return Prisma.sql`(CASE WHEN ${Prisma.raw(`"${alias}"`)}.date = ${new Date(c.day)}::date THEN ${c.share}::float8 ELSE 1 END)`;
}

type Summed = { _sum: Record<string, unknown> };

/**
 * A Prisma groupBy over day rows with the cut day scaled: `run` is called for the whole days and for the cut day alone,
 * and the cut day's sums are multiplied by `part(row)` before being added in. Rows match on `keyOf`.
 */
export async function groupCut<R extends Summed>(
  r: Range, c: DayCut | null,
  run: (date: { gte: Date; lte: Date }) => Promise<R[]>,
  keyOf: (row: R) => string, part: (row: R, c: DayCut) => number,
): Promise<R[]> {
  if (!c) return run({ gte: new Date(r.from), lte: new Date(r.to) });
  const before = addDayKey(c.day, -1);
  const [whole, last] = await Promise.all([
    r.from <= before ? run({ gte: new Date(r.from), lte: new Date(before) }) : Promise.resolve([] as R[]),
    run({ gte: new Date(c.day), lte: new Date(c.day) }),
  ]);
  const out = new Map<string, R>();
  for (const x of whole) out.set(keyOf(x), { ...x, _sum: Object.fromEntries(Object.entries(x._sum).map(([k, v]) => [k, v == null ? v : n(v)])) });
  for (const x of last) {
    const f = part(x, c);
    const k = keyOf(x);
    const have = out.get(k);
    const sums: Record<string, unknown> = { ...(have?._sum ?? {}) };
    for (const [key, v] of Object.entries(x._sum)) {
      if (v == null) continue;
      sums[key] = n(sums[key]) + n(v) * f;
    }
    out.set(k, { ...(have ?? x), _sum: sums });
  }
  return [...out.values()];
}
