// One-time catch-up after the marketing-channel rules change: re-read every non-direct
// visit's landing address with the current rules and fix its channel, campaign and
// touchpoint. Also removes the extra touchpoint when one ad click was counted twice (a tab
// reopened later still carries the same gclid/fbclid). Runs once per RULES_VERSION.
import { prisma } from "../db";
import { classifyLanding, platformOf } from "../channels";

export const RULES_VERSION = 2;

export async function reclassifySessions(opts: { budgetMs?: number } = {}) {
  const key = "sessions_reclassified";
  const done = (await prisma.setting.findUnique({ where: { key } }))?.value as { v?: number; cursor?: string } | null;
  if (done?.v === RULES_VERSION && !done.cursor) return { skipped: "already done" };
  const stop = Date.now() + (opts.budgetMs ?? 5 * 60_000);
  let cursor = done?.v === RULES_VERSION ? done.cursor ?? "" : "";
  let changed = 0, seen = 0;
  for (;;) {
    if (Date.now() > stop) {
      await prisma.setting.upsert({ where: { key }, create: { key, value: { v: RULES_VERSION, cursor } }, update: { value: { v: RULES_VERSION, cursor } } });
      return { seen, changed, finished: false };
    }
    const batch = await prisma.webSession.findMany({
      where: { id: { gt: cursor }, channel: { not: "direct" } },
      select: { id: true, referrer: true, channel: true, source: true, medium: true, campaign: true },
      orderBy: { id: "asc" }, take: 200,
    });
    if (!batch.length) break;
    cursor = batch[batch.length - 1].id;
    seen += batch.length;
    const first = await prisma.$queryRaw<{ sessionId: string; url: string | null }[]>`
      SELECT DISTINCT ON ("sessionId") "sessionId", url FROM "Event"
       WHERE "sessionId" = ANY(${batch.map((s) => s.id)}) AND url IS NOT NULL ORDER BY "sessionId", ts ASC`;
    const urlOf = new Map(first.map((e) => [e.sessionId, e.url]));
    for (const s of batch) {
      const url = urlOf.get(s.id);
      if (!url) continue;
      const c = classifyLanding({ url, referrer: s.referrer });
      const campaign = c.campaign?.slice(0, 200) ?? null;
      if (c.channel === s.channel && c.source === s.source && c.medium === s.medium && campaign === s.campaign) continue;
      changed++;
      await prisma.webSession.update({ where: { id: s.id }, data: { channel: c.channel, source: c.source, medium: c.medium, campaign } });
      await prisma.touchpoint.updateMany({ where: { sessionId: s.id }, data: { channel: c.channel, platform: platformOf(c.channel), campaignId: (c.campaignId || c.campaign)?.slice(0, 200) ?? null } });
    }
  }
  // One ad click, one touchpoint: drop the touchpoints of later visits that reused an earlier visit's click id.
  const repeats = await prisma.$executeRaw`
    DELETE FROM "Touchpoint" t USING "WebSession" s
     WHERE t."sessionId" = s.id AND s."clickId" IS NOT NULL
       AND EXISTS (SELECT 1 FROM "WebSession" s2 WHERE s2."visitorId" = s."visitorId" AND s2."clickId" = s."clickId" AND s2."startedAt" < s."startedAt")`;
  await prisma.setting.upsert({ where: { key }, create: { key, value: { v: RULES_VERSION } }, update: { value: { v: RULES_VERSION } } });
  return { seen, changed, repeatClicksRemoved: repeats, finished: true };
}
