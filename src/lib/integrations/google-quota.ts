// Google Ads API allowance. Google gives the app a fixed number of requests a day (2,880 at our access level),
// shared by everything that reads Google Ads, and refuses every read once it is used up. The count starts again at
// midnight Pacific. Every request is counted here, and the live ad sync spaces its reads so the allowance always
// lasts the whole day, whatever else is reading.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { prisma } from "../db";

const MIN = 60_000, HOUR = 60 * MIN;
const PACIFIC = "America/Los_Angeles";
const OPS_KEY = "google_ads_ops", PULL_KEY = "google_ads_live_pull";

export const DAILY_OPS = Number(process.env.GOOGLE_ADS_DAILY_OPS) || 2880;
/** Requests one live read makes per ad account: 2 for totals, 2 for purchases, 4 for ads and asset groups, 1 for hours. */
export const OPS_PER_PULL = 9;
/** Kept aside each hour for the other readers: hourly job 12, search terms 12, checks and audience lists the rest. */
const OTHERS_PER_HOUR = 30;
/** Plan on 90%, so a repair or a history load still fits. */
const USABLE = 0.9;
const BASE_GAP = 10 * MIN, MAX_GAP = HOUR;

/** Google refused a read because the allowance (or its short-term rate) is used up. */
export class GoogleQuotaError extends Error {}

type ApiError = { status?: string } | undefined;
export const isQuotaError = (e: ApiError) => e?.status === "RESOURCE_EXHAUSTED";
/** The whole day's allowance, as opposed to too many requests in one moment. */
export const isDailyQuotaError = (e: ApiError) => isQuotaError(e) && !/RESOURCE_TEMPORARILY_EXHAUSTED/.test(JSON.stringify(e));

export const quotaDay = (now: Date) => format(new TZDate(now, PACIFIC), "yyyy-MM-dd");
export function msToReset(now: Date): number {
  const p = new TZDate(now, PACIFIC);
  return new TZDate(p.getFullYear(), p.getMonth(), p.getDate() + 1, 0, 0, 0, PACIFIC).getTime() - now.getTime();
}

/** How long to leave between live reads so what is left of the allowance lasts until it starts again. */
export function pullGapMs(o: { used: number; msLeft: number; accounts: number; limit?: number }): number {
  const left = (o.limit ?? DAILY_OPS) * USABLE - o.used - (OTHERS_PER_HOUR * o.msLeft) / HOUR;
  const pulls = Math.floor(left / (OPS_PER_PULL * Math.max(1, o.accounts)));
  return pulls < 1 ? MAX_GAP : Math.min(MAX_GAP, Math.max(BASE_GAP, o.msLeft / pulls));
}

/** Count one request, by what it read, so Setting google_ads_ops shows what uses the allowance. Never stops a read. */
export async function countGoogleOp(query: string, now = new Date()) {
  const what = /\bFROM\s+(\w+)/i.exec(query)?.[1] ?? "other", day = quotaDay(now);
  const first = JSON.stringify({ day, used: 1, by: { [what]: 1 } });
  await prisma.$executeRaw`
    INSERT INTO "Setting" (key, value, "updatedAt") VALUES (${OPS_KEY}, ${first}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET "updatedAt" = now(), value = CASE WHEN "Setting".value->>'day' = ${day}
      THEN jsonb_set(jsonb_set("Setting".value, '{used}', to_jsonb(("Setting".value->>'used')::int + 1)),
        ARRAY['by', ${what}], to_jsonb(COALESCE(("Setting".value->'by'->>${what})::int, 0) + 1))
      ELSE excluded.value END`.catch((e) => console.error("[google quota]", (e as Error).message));
}

/** Google says the day's allowance is gone: trust that over our own count until it starts again. */
export async function markGoogleExhausted(now = new Date()) {
  const day = quotaDay(now);
  await prisma.$executeRaw`UPDATE "Setting" SET "updatedAt" = now(),
      value = jsonb_set(value, '{used}', to_jsonb(GREATEST((value->>'used')::int, ${DAILY_OPS}::int)))
    WHERE key = ${OPS_KEY} AND value->>'day' = ${day}`.catch((e) => console.error("[google quota]", (e as Error).message));
}

/**
 * Whether the live sync may read Google now. The last read is kept in the database and claimed in one step, so a
 * restart or two copies of the web service running side by side (every deploy) don't read twice.
 */
export async function claimGooglePull(accounts: number, now = new Date()): Promise<{ ok: boolean; everyMin: number }> {
  const row = (await prisma.setting.findUnique({ where: { key: OPS_KEY } }))?.value as { day?: string; used?: number } | undefined;
  const used = row?.day === quotaDay(now) ? Number(row.used) || 0 : 0;
  const gap = pullGapMs({ used, msLeft: msToReset(now), accounts });
  const everyMin = Math.round(gap / MIN), value = { everyMin, used };
  // A minute of slack, so a timer that fires a second early isn't put off to its next turn.
  const got = await prisma.setting.updateMany({ where: { key: PULL_KEY, updatedAt: { lt: new Date(now.getTime() - gap + MIN) } }, data: { value } });
  if (got.count) return { ok: true, everyMin };
  const made = await prisma.setting.createMany({ data: [{ key: PULL_KEY, value }], skipDuplicates: true });
  return { ok: made.count > 0, everyMin };
}
