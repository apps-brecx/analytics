// Home's "Meta ads" and "Google Ads" sections: the platform's totals for the dates, and its best and worst ads (or
// campaigns / ad groups) by a measure you pick. Built on the same queries as the channel pages (/marketing/meta,
// /marketing/google), so every number here matches the page each section links to.
import { ALL_MODELS, type Model } from "./attribution";
import { adTable, channelCredits, channelOverview, type AdLevel, type AdRow, type Totals } from "./marketing";
import { pageBySlug, type ChannelPage } from "./marketing-links";
import type { Range } from "./tz";

export type AdsPlatform = "meta" | "google";
export const ADS_PLATFORMS: AdsPlatform[] = ["meta", "google"];
/** Ranking measures, in the order the "Rank by" list shows them. */
export const RANKS = ["roas", "platRoas", "revenue", "cpa", "ctr"] as const;
export type Rank = (typeof RANKS)[number];
/** How many rows each of "Best" and "Worst" shows. */
export const PER_SIDE = 5;

/**
 * The levels each platform can rank. Google: ads (Search, Shopping...), ad groups (with Performance Max asset groups,
 * which have no single ads) and campaigns.
 */
export const LEVELS: Record<AdsPlatform, AdLevel[]> = { meta: ["ad", "adset", "campaign"], google: ["ad", "adset", "campaign"] };
export const levelWords = (p: AdsPlatform, l: AdLevel): [plural: string, one: string] =>
  l === "ad" ? ["Ads", "Ad"] : l === "adset" ? (p === "google" ? ["Ad groups", "Ad group"] : ["Ad sets", "Ad set"]) : ["Campaigns", "Campaign"];
export const PLATFORM_NAME: Record<AdsPlatform, string> = { meta: "Meta", google: "Google" };

/** This section's own choices, read from the address (`meta_level`, `meta_model`, `meta_rank`, and the same for google). */
export type AdsChoice = { level: AdLevel; model: Model; rank: Rank };
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
export function adsChoice(p: AdsPlatform, sp: SP, headerModel: Model): AdsChoice {
  const l = one(sp[`${p}_level`]) as AdLevel | null, m = one(sp[`${p}_model`]) as Model | null, r = one(sp[`${p}_rank`]) as Rank | null;
  return {
    level: l && LEVELS[p].includes(l) ? l : LEVELS[p][0],
    model: m && (ALL_MODELS as readonly string[]).includes(m) ? m : headerModel,
    rank: r && (RANKS as readonly string[]).includes(r) ? r : "roas",
  };
}

const rate = (a: number, b: number) => (b ? a / b : 0);
/** The value a row is ranked on. Higher is better for every measure except cost per order. */
export function rankValue(r: Pick<AdRow, "spend" | "revenue" | "platValue" | "orders" | "clicks" | "impressions">, rank: Rank): number | null {
  switch (rank) {
    case "roas": return rate(r.revenue, r.spend);
    case "platRoas": return rate(r.platValue, r.spend);
    case "revenue": return r.revenue;
    case "ctr": return r.impressions ? r.clicks / r.impressions : null;
    // No credited order yet: as costly as it gets, so it sorts last (worst).
    case "cpa": return r.orders > 0 ? r.spend / r.orders : Infinity;
  }
}
export const lowerIsBetter = (rank: Rank) => rank === "cpa";

/**
 * Least spend a row needs to be ranked: a few dollars of spend says nothing about an ad, and would fill "Worst" with
 * ads that barely ran. 1% of the platform's spend in the dates, at least $20.
 */
export const minSpend = (totalSpend: number) => Math.max(20, Math.round(totalSpend * 0.01));

export type Ranked = { best: AdRow[]; worst: AdRow[]; ranked: number; small: number; smallSpend: number; min: number };
/**
 * Best and worst rows by the measure. Rows below the minimum spend are counted, not ranked. With 2×PER_SIDE or fewer
 * rankable rows, the list is split in half so nothing shows twice. Ties go to the row with more spend.
 */
export function rankRows(rows: AdRow[], rank: Rank, totalSpend: number): Ranked {
  const min = minSpend(totalSpend);
  const ok = rows.filter((r) => r.spend >= min && rankValue(r, rank) != null);
  const small = rows.filter((r) => r.spend > 0 && r.spend < min);
  const sign = lowerIsBetter(rank) ? -1 : 1;
  const sorted = [...ok].sort((a, b) => {
    const va = rankValue(a, rank)!, vb = rankValue(b, rank)!;
    if (va === vb) return b.spend - a.spend;
    return sign * (vb > va ? 1 : -1);
  });
  const k = Math.min(PER_SIDE, Math.ceil(sorted.length / 2));
  const best = sorted.slice(0, k);
  // Worst first: the row that did worst at the top, ties to the bigger spender (more money lost).
  const worst = sorted.slice(k).reverse().slice(0, PER_SIDE).sort((a, b) => {
    const va = rankValue(a, rank)!, vb = rankValue(b, rank)!;
    if (va === vb) return b.spend - a.spend;
    return sign * (va > vb ? 1 : -1);
  });
  return { best, worst, ranked: sorted.length, small: small.length, smallSpend: small.reduce((s, r) => s + r.spend, 0), min };
}

export type AdsSection = {
  page: ChannelPage; choice: AdsChoice; totals: Totals; prev: Totals | null; ranked: Ranked;
  /** Credited sales the ad links did not tie to any one row at this level (in the totals, not in the rows). */
  untied: number;
  /** Spend the platform doesn't report per row at this level (Google: Performance Max has no single ads). */
  spendOutside: number;
  levels: AdLevel[];
};

export async function adsSection(p: AdsPlatform, choice: AdsChoice, o: { range: Range; compareRange: Range | null; channels: string[]; window: number }): Promise<AdsSection> {
  const page = pageBySlug(p)!;
  const opts = { range: o.range, channels: o.channels, model: choice.model, window: o.window };
  const [{ totals }, prev, data] = await Promise.all([
    channelOverview(page, opts),
    o.compareRange ? channelOverview(page, { ...opts, range: o.compareRange }).then((x) => x.totals) : Promise.resolve(null),
    channelCredits(page, opts),
  ]);
  // Meta only offers "Ads" when the account has ads on record (it always does once connected).
  const levels = LEVELS[p].filter((l) => l !== "ad" || data.ents.some((e) => e.level === "ad"));
  const level = levels.includes(choice.level) ? choice.level : levels[0];
  const rows = await adTable(page, level, opts, data, "ran");
  // A row without an id ("not in the link") or only named in the link can't be ranked: it has no spend of its own.
  const real = rows.filter((r) => r.id);
  const untied = rows.filter((r) => !r.id).reduce((s, r) => s + r.revenue, 0);
  const spendOutside = Math.max(0, totals.spend - totals.manualSpend - real.reduce((s, r) => s + r.spend, 0));
  return { page, choice: { ...choice, level }, totals, prev, ranked: rankRows(real, choice.rank, totals.spend), untied, spendOutside, levels };
}
