import { prisma } from "../db";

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
