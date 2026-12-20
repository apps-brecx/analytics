// Google Ads detail under the ad group and campaign totals: each ad (Search, Shopping, Display, Demand Gen...) and each
// Performance Max asset group, with its own spend, impressions, clicks and purchases.
//
// The totals stay exactly what Google reports for each ad group and campaign: each total row is replaced by its detail
// rows plus a remainder row for whatever the detail doesn't cover (adId / asset group empty). So anything that adds up a
// campaign or ad group (Home, Marketing, the hourly data check) gets the same numbers as before.
import { num, type StatRow } from "./ads-common";

type Res = Record<string, Record<string, unknown>>;
export type DetailRow = StatRow & { parentAdset: string | null };

/** Readable name for an ad: its own name, else its first two headlines, else its kind. */
export function adName(ad: Record<string, unknown>, adGroupName: string): string {
  const name = typeof ad.name === "string" ? ad.name.trim() : "";
  if (name) return name;
  const rsa = (ad.responsiveSearchAd as { headlines?: { text?: string }[] } | undefined)?.headlines ?? [];
  const heads = rsa.map((h) => h.text?.trim()).filter(Boolean).slice(0, 2);
  if (heads.length) return heads.join(" | ");
  const type = String(ad.type ?? "");
  if (type === "SHOPPING_PRODUCT_AD") return `Product ad · ${adGroupName}`;
  const words = type.toLowerCase().replace(/_/g, " ").replace(/\bad$/, "").trim();
  return `${words ? words.charAt(0).toUpperCase() + words.slice(1) + " ad" : "Ad"} ${String(ad.id ?? "")}`.trim();
}

/** An ad's kind for the "format" column: search, shopping, image, video... */
export function adFormat(type: string): string | null {
  if (!type) return null;
  if (/SHOPPING/.test(type)) return "shopping";
  if (/SEARCH|TEXT/.test(type)) return "search";
  if (/VIDEO/.test(type)) return "video";
  if (/IMAGE|DISPLAY/.test(type)) return "image";
  return type.toLowerCase();
}

const base = (accountId: string, date: string, campaignId: string, adsetId: string | null, adId: string | null, parentAdset: string | null): DetailRow => ({
  platform: "google", date, accountId, campaignId, adsetId, adId, parentAdset,
  spend: 0, impressions: 0, clicks: 0, platPurchases: 0, platValue: 0, platPurchasesClick: 0, platValueClick: 0, platPurchasesView: 0, platValueView: null,
});

/**
 * Turn the ad and asset group reports into detail rows. `purchases` (by day of purchase, Purchase category) replace
 * Google's default conversions in platPurchases / platValue, like the totals; without them the default column stays.
 */
export function detailRows(accountId: string, ads: Res[], groups: Res[], purchases: { ads: Res[] | null; groups: Res[] | null }): DetailRow[] {
  const rows = new Map<string, DetailRow>();
  const key = (d: string, c: string, s: string | null, a: string | null) => `${d}|${c}|${s ?? ""}|${a ?? ""}`;
  const stat = (r: DetailRow, m: Record<string, unknown>, usePurchases: boolean) => {
    r.spend += num(m.costMicros) / 1e6; r.impressions += num(m.impressions); r.clicks += num(m.clicks);
    r.platPurchasesClick = (r.platPurchasesClick ?? 0) + num(m.conversions); r.platValueClick = (r.platValueClick ?? 0) + num(m.conversionsValue);
    r.platPurchasesView = (r.platPurchasesView ?? 0) + num(m.viewThroughConversions);
    if (!usePurchases) { r.platPurchases += num(m.conversions); r.platValue += num(m.conversionsValue); }
  };
  const get = (d: string, c: string, s: string | null, a: string | null, parent: string | null) => {
    const k = key(d, c, s, a);
    if (!rows.has(k)) rows.set(k, base(accountId, d, c, s, a, parent));
    return rows.get(k)!;
  };
  for (const r of ads) {
    const ag = String(r.adGroup?.id ?? ""), ad = String((r.adGroupAd?.ad as { id?: unknown } | undefined)?.id ?? "");
    if (!ag || !ad) continue;
    stat(get(String(r.segments.date), String(r.campaign.id), ag, ad, ag), r.metrics, purchases.ads != null);
  }
  for (const r of groups) {
    const g = String(r.assetGroup?.id ?? "");
    if (!g) continue;
    stat(get(String(r.segments.date), String(r.campaign.id), g, null, null), r.metrics, purchases.groups != null);
  }
  const buy = (r: DetailRow, m: Record<string, unknown>) => { r.platPurchases += num(m.conversionsByConversionDate); r.platValue += num(m.conversionsValueByConversionDate); };
  for (const r of purchases.ads ?? []) {
    const ag = String(r.adGroup?.id ?? ""), ad = String((r.adGroupAd?.ad as { id?: unknown } | undefined)?.id ?? "");
    if (ag && ad && String(r.segments.conversionActionCategory) === "PURCHASE") buy(get(String(r.segments.date), String(r.campaign.id), ag, ad, ag), r.metrics);
  }
  for (const r of purchases.groups ?? []) {
    const g = String(r.assetGroup?.id ?? "");
    if (g && String(r.segments.conversionActionCategory) === "PURCHASE") buy(get(String(r.segments.date), String(r.campaign.id), g, null, null), r.metrics);
  }
  return [...rows.values()];
}

const FIELDS = ["spend", "impressions", "clicks", "platPurchases", "platValue", "platPurchasesClick", "platValueClick", "platPurchasesView"] as const;
const small = (f: (typeof FIELDS)[number]) => (f === "impressions" || f === "clicks" ? 0.5 : 0.005);

/**
 * Replace each total row (an ad group, or a Performance Max campaign) by its detail rows plus a remainder for what the
 * detail doesn't cover. A total whose detail adds up to more than the total itself (by more than rounding) keeps the
 * total row alone: the sums must never change.
 */
export function splitTotals(totals: StatRow[], detail: DetailRow[]): { rows: StatRow[]; split: number; kept: number } {
  const kids = new Map<string, DetailRow[]>();
  for (const d of detail) {
    const k = `${d.date}|${d.campaignId}|${d.parentAdset ?? ""}`;
    kids.set(k, [...(kids.get(k) ?? []), d]);
  }
  const out: StatRow[] = [];
  let split = 0, kept = 0;
  for (const t of totals) {
    const list = t.adId == null ? kids.get(`${t.date}|${t.campaignId}|${t.adsetId ?? ""}`) : undefined;
    if (!list?.length) { out.push(t); continue; }
    const sum = (f: (typeof FIELDS)[number]) => list.reduce((s, r) => s + num(r[f]), 0);
    const over = FIELDS.some((f) => sum(f) - num(t[f]) > Math.max(small(f), Math.abs(num(t[f])) * 0.001));
    if (over) { out.push(t); kept++; continue; }
    split++;
    for (const d of list) { const r: StatRow & { parentAdset?: string | null } = { ...d }; delete r.parentAdset; out.push(r); }
    const rest: StatRow = { ...t };
    let any = false;
    for (const f of FIELDS) {
      const v = Math.max(0, num(t[f]) - sum(f));
      (rest as Record<string, unknown>)[f] = f === "impressions" || f === "clicks" ? Math.round(v) : Math.round(v * 1e6) / 1e6;
      if (v > small(f)) any = true;
    }
    if (any) out.push(rest);
  }
  return { rows: out, split, kept };
}
