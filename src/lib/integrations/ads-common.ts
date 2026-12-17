import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { prisma } from "../db";
import { addDayKey } from "../days";

export type StatRow = {
  platform: string; date: string; accountId: string; campaignId: string; adsetId: string | null; adId: string | null;
  spend: number; impressions: number; reach?: number | null; clicks: number; video3s?: number | null; videoP50?: number | null; videoP100?: number | null;
  platPurchases: number; platValue: number; platPurchasesClick?: number | null; platValueClick?: number | null; platPurchasesView?: number | null; platValueView?: number | null;
};

/** Replace a platform's stats for a date range (platforms restate recent days). */
export async function replaceStats(platform: string, accountId: string, from: string, to: string, rows: StatRow[]) {
  await prisma.$transaction(async (tx) => {
    // The frequent refresh and the hourly job can overlap; one at a time per account, or a day could be written twice.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`adstats:${platform}:${accountId}`}))`;
    await tx.adStatDaily.deleteMany({ where: { platform, accountId, date: { gte: new Date(from), lte: new Date(to) } } });
    for (let i = 0; i < rows.length; i += 1000) {
      await tx.adStatDaily.createMany({ data: rows.slice(i, i + 1000).map((r) => ({ ...r, date: new Date(r.date) })) });
    }
  }, { timeout: 120_000 });
}

export async function upsertEntity(e: { platform: string; level: "campaign" | "adset" | "ad"; externalId: string; accountId: string; campaignId?: string | null; adsetId?: string | null; name: string; status?: string | null; objective?: string | null; thumbnail?: string | null; creativeId?: string | null; landingUrl?: string | null; format?: string | null; createdTime?: Date | null }) {
  const id = `${e.platform}:${e.level}:${e.externalId}`;
  const data = { ...e, campaignId: e.campaignId ?? null, adsetId: e.adsetId ?? null };
  await prisma.adEntity.upsert({ where: { id }, create: { id, ...data }, update: data });
}

export async function markSync(source: string, ok: boolean, rows: number, message?: string) {
  await prisma.syncStatus.upsert({ where: { source }, create: { source, ranAt: new Date(), ok, rows, message }, update: { ranAt: new Date(), ok, rows, message: message ?? null } });
}

export const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));

export type HourRow = { date: string; hour: number; spend: number };

/**
 * The store-time day and hour of an hour a platform reports in its ad account's time zone (`date` YYYY-MM-DD,
 * `hour` 0-23). The same when the account runs on the store's time zone, as Syruvia's do.
 */
export function toStoreHour(date: string, hour: number, accountTz: string | null | undefined, storeTz: string): { date: string; hour: number } {
  if (!accountTz || accountTz === storeTz) return { date, hour };
  const [y, m, d] = date.split("-").map(Number);
  const at = new TZDate(y, m - 1, d, hour, 0, 0, accountTz);
  const local = new TZDate(at.getTime(), storeTz);
  return { date: format(local, "yyyy-MM-dd"), hour: local.getHours() };
}

/**
 * The account days to ask a platform for so every hour of store days from..to is covered: one day more on each side
 * when the account runs on another time zone (a Pacific-time account's 9pm is the store's midnight), never past the
 * account's today.
 */
export function accountDays(from: string, to: string, accountTz: string | null | undefined, storeTz: string): { since: string; until: string } {
  if (!accountTz || accountTz === storeTz) return { since: from, until: to };
  const today = format(new TZDate(Date.now(), accountTz), "yyyy-MM-dd");
  const later = addDayKey(to, 1);
  return { since: addDayKey(from, -1), until: later < today ? later : today };
}

/** Replace an ad account's hourly spend for store days from..to (rows outside them are dropped). */
export async function replaceHourly(platform: string, accountId: string, from: string, to: string, rows: HourRow[]) {
  const keep = new Map<string, HourRow>();
  for (const r of rows) {
    if (r.date < from || r.date > to) continue;
    const k = `${r.date}|${r.hour}`;
    const had = keep.get(k);
    keep.set(k, had ? { ...had, spend: had.spend + r.spend } : r); // two account hours on one store hour (clock change)
  }
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`adhours:${platform}:${accountId}`}))`;
    await tx.adSpendHourly.deleteMany({ where: { platform, accountId, date: { gte: new Date(from), lte: new Date(to) } } });
    const data = [...keep.values()].filter((r) => r.spend).map((r) => ({ platform, accountId, date: new Date(r.date), hour: r.hour, spend: Math.round(r.spend * 100) / 100 }));
    for (let i = 0; i < data.length; i += 1000) await tx.adSpendHourly.createMany({ data: data.slice(i, i + 1000) });
  }, { timeout: 120_000 });
  return keep.size;
}
