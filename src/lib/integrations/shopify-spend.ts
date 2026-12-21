// Spend that Shopify itself bills for, read from Shopify's own reports so nobody has to type it in:
//  - Shop Campaigns (pay-per-sale ads in the Shop app): ShopifyQL shop_campaign_insights, by day.
//  - Shopify Email sending costs: ShopifyQL marketing_engagements for the shopify_email channel, by day.
// Both used to be copied by hand from the Shopify bill into ManualSpend and stopped being updated
// (Shop Campaigns after Dec 14, Shopify Email after Dec 11, 2026). They are stored in the same
// ManualSpend rows (same channel and label), so every page that already counts them keeps working;
// each run replaces those rows for the days it reads.
import { prisma } from "../db";
import { addDayKey, todayKey } from "../tz";
import { shopifyGql } from "./shopify";

type Rows = Record<string, string | null>[];
async function ql(query: string): Promise<Rows> {
  const d = await shopifyGql<{ shopifyqlQuery: { parseErrors: string[]; tableData: { rows: Rows } | null } }>(
    `query($q:String!){ shopifyqlQuery(query: $q) { parseErrors tableData { rows } } }`, { q: query });
  if (d.shopifyqlQuery.parseErrors?.length) throw new Error(`ShopifyQL: ${d.shopifyqlQuery.parseErrors.join("; ")}`);
  return d.shopifyqlQuery.tableData?.rows ?? [];
}

/** The two spend sources: which ManualSpend channel/label they fill and the ShopifyQL that reads them. */
export const SHOPIFY_SPEND = [
  { channel: "shop_app", label: "Shop Campaigns", metric: "shop_campaign_ad_spend", query: (from: string, to: string) => `FROM shop_campaign_insights SHOW shop_campaign_ad_spend TIMESERIES day SINCE ${from} UNTIL ${to} ORDER BY day` },
  { channel: "email", label: "Shopify Email", metric: "engagements_ad_spend", query: (from: string, to: string) => `FROM marketing_engagements SHOW engagements_ad_spend WHERE marketing_channel = 'shopify_email' TIMESERIES day SINCE ${from} UNTIL ${to} ORDER BY day` },
] as const;

/** Day -> amount (rounded to cents, zero days dropped) from ShopifyQL rows. */
export function dailyAmounts(rows: Rows, metric: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const day = String(r.day ?? "").slice(0, 10);
    const amt = Math.round(Number(r[metric] ?? 0) * 100) / 100;
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && amt > 0) out.set(day, amt);
  }
  return out;
}

/**
 * Re-reads Shop Campaigns and Shopify Email spend for [from, to] and replaces the stored days.
 * A source that fails keeps its stored rows untouched (nothing is deleted without new numbers).
 */
export async function syncShopifySpend(from: string, to: string) {
  const out: Record<string, unknown> = {};
  for (const s of SHOPIFY_SPEND) {
    try {
      const days = dailyAmounts(await ql(s.query(from, to)), s.metric);
      await prisma.$transaction([
        prisma.manualSpend.deleteMany({ where: { channel: s.channel, label: s.label, date: { gte: new Date(from), lte: new Date(to) } } }),
        prisma.manualSpend.createMany({ data: [...days].map(([day, amount]) => ({ channel: s.channel, label: s.label, date: new Date(day), amount })) }),
      ]);
      out[s.label] = { days: days.size, total: Math.round([...days.values()].reduce((a, b) => a + b, 0) * 100) / 100 };
    } catch (e) {
      out[s.label] = { error: String((e as Error).message ?? e).slice(0, 300) };
    }
  }
  return out;
}

/** Live task: the last 7 days every run; the first good run also loads 13 months of history once. */
export async function shopifySpendLive() {
  const today = todayKey();
  const done = await prisma.setting.findUnique({ where: { key: "shopify_spend_history" } });
  const from = done ? addDayKey(today, -6) : addDayKey(today, -400);
  const res = await syncShopifySpend(from, today);
  if (!done && Object.values(res).every((r) => !(r as { error?: string }).error)) {
    await prisma.setting.upsert({ where: { key: "shopify_spend_history" }, create: { key: "shopify_spend_history", value: { from, at: new Date().toISOString() } }, update: { value: { from, at: new Date().toISOString() } } });
  }
  const failed = Object.entries(res).filter(([, r]) => (r as { error?: string }).error);
  // A failure must show as a failed task (health page + alarms), not pass quietly.
  if (failed.length) throw new Error(`Shopify spend: ${failed.map(([k, r]) => `${k}: ${(r as { error: string }).error}`).join(" | ")}`);
  return { from, ...res };
}
