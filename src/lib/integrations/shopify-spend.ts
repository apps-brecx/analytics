// Marketing costs Shopify itself bills for, read from Shopify's own reports every hour:
//  - Shop Campaigns (pay-per-sale ads in the Shop app): shop_campaign_insights, by day.
//  - Shopify Email (cost of sending): marketing_engagements for the shopify_email channel, by day.
// Until Dec 2026 both were copied by hand from the Shopify bill, once, and stopped where the copying stopped.
// They fill the same ManualSpend rows (same channel and label), which every spend, ROAS and profit figure adds in,
// so no page needs to know where they come from. A run replaces the days it reads.
import { prisma } from "../db";
import { addDayKey, todayKey } from "../tz";
import { shopifyGql } from "./shopify";

type Rows = Record<string, string | null>[];
type Source = { channel: string; label: string; metric: string; from: string };
export const SHOPIFY_SPEND: Source[] = [
  { channel: "shop_app", label: "Shop Campaigns", metric: "shop_campaign_ad_spend", from: "shop_campaign_insights SHOW shop_campaign_ad_spend" },
  { channel: "email", label: "Shopify Email", metric: "engagements_ad_spend", from: "marketing_engagements SHOW engagements_ad_spend WHERE marketing_channel = 'shopify_email'" },
];
/** True for a cost this sync fills in, which nobody should add or delete by hand. */
export const isShopifySpend = (s: { channel: string; label: string }) => SHOPIFY_SPEND.some((x) => x.channel === s.channel && x.label === s.label);

const HISTORY_DAYS = 400, REREAD_DAYS = 30;
const SETTING = "shopify_spend_through"; // label -> last day read without a problem

async function report(s: Source, unit: "day" | "month", from: string, to: string): Promise<Rows> {
  const d = await shopifyGql<{ shopifyqlQuery: { parseErrors: string[]; tableData: { rows: Rows } | null } }>(
    `query($q:String!){ shopifyqlQuery(query: $q) { parseErrors tableData { rows } } }`,
    { q: `FROM ${s.from} TIMESERIES ${unit} SINCE ${from} UNTIL ${to} ORDER BY ${unit}` });
  if (d.shopifyqlQuery.parseErrors?.length) throw new Error(`ShopifyQL: ${d.shopifyqlQuery.parseErrors.join("; ")}`);
  return d.shopifyqlQuery.tableData?.rows ?? [];
}

/**
 * Amount per day in cents-rounded dollars; days without a cost are left out. Shopify answers with a row for every
 * day asked for, also the empty ones, so a missing day means an incomplete answer: that throws, and nothing stored
 * is replaced by it.
 */
export function dailyAmounts(rows: Rows, metric: string, from: string, to: string): Map<string, number> {
  const got = new Map(rows.map((r) => [String(r.day ?? "").slice(0, 10), r[metric]]));
  const out = new Map<string, number>();
  for (let day = from; day <= to; day = addDayKey(day, 1)) {
    if (!got.has(day)) throw new Error(`Shopify's report has no row for ${day}`);
    const amount = Math.round(Number(got.get(day) ?? 0) * 100) / 100;
    if (!Number.isFinite(amount)) throw new Error(`Shopify's report has no number for ${day}`);
    if (amount) out.set(day, amount);
  }
  return out;
}

/** First day to read: 13 months the first time, then the last 30 days, or further back after a longer break. */
export function readFrom(through: string | undefined, today: string): string {
  return addDayKey(through && through < today ? through : today, through ? -REREAD_DAYS : -HISTORY_DAYS);
}

/** Reads one cost for these days and puts it in place of what is stored. */
async function replaceDays(s: Source, from: string, to: string) {
  const days = dailyAmounts(await report(s, "day", from, to), s.metric, from, to);
  await prisma.$transaction([
    prisma.manualSpend.deleteMany({ where: { channel: s.channel, label: s.label, date: { gte: new Date(from), lte: new Date(to) } } }),
    prisma.manualSpend.createMany({ data: [...days].map(([day, amount]) => ({ channel: s.channel, label: s.label, date: new Date(day), amount })) }),
  ]);
  return { from, days: days.size, total: Math.round([...days.values()].reduce((a, b) => a + b, 0) * 100) / 100 };
}

/** The hourly run. One cost failing doesn't stop the other, but the run counts as failed so the checks report it. */
export async function syncShopifySpend() {
  const today = todayKey(), out: Record<string, unknown> = {}, failed: string[] = [];
  const through = { ...(((await prisma.setting.findUnique({ where: { key: SETTING } }))?.value ?? {}) as Record<string, string>) };
  for (const s of SHOPIFY_SPEND) {
    try {
      out[s.label] = await replaceDays(s, readFrom(through[s.label], today), today);
      through[s.label] = today;
    } catch (e) { failed.push(`${s.label}: ${(e as Error).message}`); }
  }
  await prisma.setting.upsert({ where: { key: SETTING }, create: { key: SETTING, value: through }, update: { value: through } });
  if (failed.length) throw new Error(failed.join(" | "));
  return out;
}

/** Stored cost and Shopify's own total, per calendar month from a month's first day up to `to`. */
export async function shopifySpendMonths(from: string, to: string) {
  const out: { label: string; month: string; ours: number; theirs: number }[] = [];
  for (const s of SHOPIFY_SPEND) {
    const [theirs, ours] = await Promise.all([
      report(s, "month", from, to),
      prisma.manualSpend.findMany({ where: { channel: s.channel, label: s.label, date: { gte: new Date(from), lte: new Date(to) } }, select: { date: true, amount: true } }),
    ]);
    if (!theirs.length) throw new Error(`Shopify's report on ${s.label} came back empty`);
    for (const r of theirs) {
      const month = String(r.month).slice(0, 7);
      out.push({ label: s.label, month, theirs: Number(r[s.metric] ?? 0), ours: ours.filter((o) => o.date.toISOString().startsWith(month)).reduce((a, o) => a + Number(o.amount), 0) });
    }
  }
  return out;
}

/** Reads whole days again for the costs whose months don't match (the hourly check's repair). */
export async function rereadShopifySpend(labels: string[], from: string, to: string) {
  for (const s of SHOPIFY_SPEND) if (labels.includes(s.label)) await replaceDays(s, from, to);
}
