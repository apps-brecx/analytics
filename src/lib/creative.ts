// Creative analysis: every ad across Meta, Google and TikTok with its own
// metrics, the revenue our model credits it, and signs of fatigue.
import { prisma } from "./db";
import { attributionTable, type AttrRow } from "./attribution-report";
import type { Range } from "./tz";

export type CreativeRow = AttrRow & {
  format: string | null; landingUrl: string | null; video3s: number; videoP50: number; videoP100: number;
  ctrEarly: number | null; ctrLate: number | null; days: number;
};

const n = (v: unknown) => (v == null ? 0 : Number(v));
/** Credited sales per platform that could not be tied to one ad (Performance Max, no click id...). */
export type Untied = Record<string, { orders: number; revenue: number }>;
export type CreativeRows = CreativeRow[] & { untied: Untied };

export async function creatives(opts: { range: Range; channels: string[]; model: string; window: number }): Promise<CreativeRows> {
  const platforms = ["meta_paid", "google_paid", "tiktok_paid"];
  const tables = await Promise.all(platforms.map((channel) => attributionTable({ ...opts, level: "ad", channel })));
  const untied: Untied = {};
  for (const r of tables.flat()) if (r.key === "(unknown)" && r.platform && (r.orders > 0 || r.revenue > 0)) untied[r.platform] = { orders: r.orders, revenue: r.revenue };
  const rows = tables.flat().filter((r) => r.key !== "(unknown)" && (r.spend > 0 || r.revenue > 0));
  if (!rows.length) return Object.assign([], { untied });
  const dateWhere = { gte: new Date(opts.range.from), lte: new Date(opts.range.to) };
  const [video, ents, daily] = await Promise.all([
    prisma.adStatDaily.groupBy({ by: ["platform", "adId"], where: { date: dateWhere, adId: { in: rows.map((r) => r.key) } }, _sum: { video3s: true, videoP50: true, videoP100: true } }),
    prisma.adEntity.findMany({ where: { level: "ad", externalId: { in: rows.map((r) => r.key) } }, select: { platform: true, externalId: true, format: true, landingUrl: true } }),
    prisma.adStatDaily.groupBy({ by: ["platform", "adId", "date"], where: { date: dateWhere, adId: { in: rows.map((r) => r.key) } }, _sum: { impressions: true, clicks: true } }),
  ]);
  const v = new Map(video.map((x) => [`${x.platform}:${x.adId}`, x._sum]));
  const e = new Map(ents.map((x) => [`${x.platform}:${x.externalId}`, x]));
  // Fatigue: CTR in the ad's first 7 active days in range vs its last 7.
  const byAd = new Map<string, { date: Date; imp: number; clk: number }[]>();
  for (const d of daily) {
    const k = `${d.platform}:${d.adId}`;
    byAd.set(k, [...(byAd.get(k) ?? []), { date: d.date, imp: n(d._sum.impressions), clk: n(d._sum.clicks) }]);
  }
  return Object.assign(rows.map((r) => {
    const k = `${r.platform}:${r.key}`;
    const days = (byAd.get(k) ?? []).filter((x) => x.imp > 0).sort((a, b) => +a.date - +b.date);
    const ctr = (xs: typeof days) => { const imp = xs.reduce((s, x) => s + x.imp, 0); return imp >= 500 ? xs.reduce((s, x) => s + x.clk, 0) / imp : null; };
    const enough = days.length >= 14;
    return {
      ...r, format: e.get(k)?.format ?? null, landingUrl: e.get(k)?.landingUrl ?? null,
      video3s: n(v.get(k)?.video3s), videoP50: n(v.get(k)?.videoP50), videoP100: n(v.get(k)?.videoP100),
      ctrEarly: enough ? ctr(days.slice(0, 7)) : null, ctrLate: enough ? ctr(days.slice(-7)) : null, days: days.length,
    };
  }), { untied });
}
