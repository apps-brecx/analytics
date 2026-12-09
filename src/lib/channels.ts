// Two different "channel" ideas live here:
//  1. SALES channel = where Shopify says the order was placed (Online Store,
//     Faire, Temu...). The user ticks which ones count in the dashboard.
//  2. MARKETING channel = how a visitor arrived (Meta ad, Google ad, email,
//     organic search...). Used for sessions, touchpoints and attribution.

export function salesChannelKey(name: string): string {
  return name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "unknown";
}

/** The Shopify name of an order's sales channel, from the Admin API order. */
export function salesChannelName(o: {
  channelInformation?: { channelDefinition?: { channelName?: string | null; subChannelName?: string | null } | null; app?: { title?: string | null } | null } | null;
  app?: { name?: string | null } | null;
  sourceName?: string | null;
}): string {
  const def = o.channelInformation?.channelDefinition;
  if (def?.channelName) return def.subChannelName && def.subChannelName !== def.channelName ? `${def.channelName}` : def.channelName;
  if (o.channelInformation?.app?.title) return o.channelInformation.app.title;
  if (o.app?.name) return o.app.name;
  const s = (o.sourceName || "").toLowerCase();
  if (s === "web") return "Online Store";
  if (s === "shopify_draft_order") return "Draft Orders";
  if (s === "pos") return "Point of Sale";
  return o.sourceName || "Unknown";
}

// ------------------------------------------------------------ marketing

export const MARKETING_CHANNELS = {
  meta_paid: { label: "Meta Ads", platform: "meta", paid: true },
  google_paid: { label: "Google Ads", platform: "google", paid: true },
  tiktok_paid: { label: "TikTok Ads", platform: "tiktok", paid: true },
  snapchat_paid: { label: "Snapchat Ads", platform: "snapchat", paid: true },
  microsoft_paid: { label: "Microsoft Ads", platform: "microsoft", paid: true },
  pinterest_paid: { label: "Pinterest Ads", platform: "pinterest", paid: true },
  other_paid: { label: "Other paid", platform: null, paid: true },
  email: { label: "Email", platform: "klaviyo", paid: false },
  sms: { label: "SMS", platform: "klaviyo", paid: false },
  affiliate: { label: "Affiliates & influencers", platform: null, paid: false },
  organic_social: { label: "Organic social", platform: null, paid: false },
  organic_search: { label: "Organic search", platform: null, paid: false },
  ai_assistant: { label: "AI assistants", platform: null, paid: false },
  shop_app: { label: "Shop app", platform: null, paid: false },
  referral: { label: "Referral", platform: null, paid: false },
  direct: { label: "Direct", platform: null, paid: false },
} as const;
export type MarketingChannel = keyof typeof MARKETING_CHANNELS;

export function channelLabel(c: string): string {
  return (MARKETING_CHANNELS as Record<string, { label: string }>)[c]?.label ?? c;
}

const CLICK_IDS: [string, MarketingChannel][] = [
  ["fbclid", "meta_paid"], // also on organic FB links; resolved with utm below
  ["gclid", "google_paid"], ["gbraid", "google_paid"], ["wbraid", "google_paid"],
  ["ttclid", "tiktok_paid"], ["ScCid", "snapchat_paid"], ["sccid", "snapchat_paid"],
  ["msclkid", "microsoft_paid"], ["epik", "pinterest_paid"],
];

export type Landing = {
  url: string;            // full landing URL
  referrer?: string | null;
};

export type Classified = {
  channel: MarketingChannel;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  clickIdType: string | null;
  clickId: string | null;
  adId: string | null;
};

const SEARCH = /(^|\.)(google|bing|yahoo|duckduckgo|ecosia|baidu|yandex|brave)\./;
const SOCIAL = /(^|\.)(facebook|fb|instagram|messenger|tiktok|pinterest|snapchat|reddit|youtube|twitter|x|t|linkedin|threads)\.(com|co|me|net)$/;
const AI = /(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|meta\.ai)/;
const EMAIL_REF = /(mail\.google|outlook\.|mail\.yahoo|klaviyo|klclick|ctrk\.klclick)/;

function host(u: string | null | undefined): string | null {
  if (!u) return null;
  try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
}

/** Classify how a session arrived, from its landing URL and referrer. */
export function classifyLanding(l: Landing, ownHosts: string[] = ["syruvia.com", "syruvia.myshopify.com", "1afd15-57.myshopify.com", "checkout.syruvia.com"]): Classified {
  let q: URLSearchParams;
  try { q = new URL(l.url).searchParams; } catch { q = new URLSearchParams(); }
  const g = (k: string) => q.get(k) || null;
  const source = g("utm_source")?.toLowerCase() ?? null;
  const medium = g("utm_medium")?.toLowerCase() ?? null;
  const out: Classified = {
    channel: "direct", source, medium,
    campaign: g("utm_campaign"), content: g("utm_content"), term: g("utm_term"),
    clickIdType: null, clickId: null,
    adId: g("ad_id") || g("utm_id") || null,
  };
  for (const [k] of CLICK_IDS) {
    const v = q.get(k);
    if (v) { out.clickIdType = k.toLowerCase(); out.clickId = v; break; }
  }
  if (q.get("_kx")) { out.clickIdType = out.clickIdType ?? "_kx"; }

  const paidMedium = medium && /(cpc|ppc|paid|cpm|ads?|display|paidsocial|paid_social|retargeting)/.test(medium);
  const s = source ?? "";

  // 1. UTMs win when present.
  if (source || medium) {
    if (medium === "sms" || s === "attentive" || s === "postscript" || (s === "klaviyo" && medium === "sms")) out.channel = "sms";
    else if (medium === "email" || s === "klaviyo" || s === "email" || s === "newsletter") out.channel = "email";
    else if (/(affiliate|influencer|creator|partner|impact)/.test(medium ?? "") || /(affiliate|influencer|shopmy|impact|refersion|social_snowball|goaffpro|awin)/.test(s)) out.channel = "affiliate";
    else if (/(facebook|fb|instagram|ig|meta|an|msg)/.test(s) && (paidMedium || out.clickIdType === "fbclid" || !!g("fbclid"))) out.channel = paidMedium || s === "facebook" || s === "fb" || s === "meta" || s === "ig" || s === "instagram" ? "meta_paid" : "organic_social";
    else if (/(google|youtube)/.test(s) && (paidMedium || out.clickIdType?.match(/gclid|gbraid|wbraid/))) out.channel = "google_paid";
    else if (/tiktok/.test(s)) out.channel = paidMedium || out.clickIdType === "ttclid" ? "tiktok_paid" : "organic_social";
    else if (/snap/.test(s)) out.channel = paidMedium || out.clickIdType === "sccid" ? "snapchat_paid" : "organic_social";
    else if (/(bing|microsoft)/.test(s) && paidMedium) out.channel = "microsoft_paid";
    else if (/pinterest/.test(s)) out.channel = paidMedium ? "pinterest_paid" : "organic_social";
    else if (/(shop_app|shop\.app)/.test(s)) out.channel = "shop_app";
    else if (/(chatgpt|openai|perplexity|claude|gemini|copilot)/.test(s)) out.channel = "ai_assistant";
    else if (medium === "social" || medium === "organic_social") out.channel = "organic_social";
    else if (medium === "organic") out.channel = "organic_search";
    else if (paidMedium) out.channel = "other_paid";
    else out.channel = "referral";
    return out;
  }

  // 2. Click ids with no UTMs.
  if (out.clickIdType && out.clickIdType !== "_kx") {
    const hit = CLICK_IDS.find(([k]) => k.toLowerCase() === out.clickIdType);
    if (hit) { out.channel = hit[1]; out.source = hit[1].replace("_paid", ""); out.medium = "cpc"; }
    return out;
  }
  if (out.clickIdType === "_kx") { out.channel = "email"; out.source = "klaviyo"; out.medium = "email"; return out; }

  // 3. Referrer.
  const h = host(l.referrer);
  if (!h || ownHosts.some((o) => h === o || h.endsWith("." + o))) { out.channel = "direct"; return out; }
  out.source = h;
  if (AI.test(h)) { out.channel = "ai_assistant"; out.medium = "referral"; }
  else if (SEARCH.test(h)) { out.channel = "organic_search"; out.medium = "organic"; }
  else if (SOCIAL.test(h) || /(^|\.)(l\.facebook|lm\.facebook|l\.instagram)\.com$/.test(h)) { out.channel = "organic_social"; out.medium = "social"; }
  else if (EMAIL_REF.test(h)) { out.channel = "email"; out.medium = "email"; }
  else if (/shop\.app$/.test(h)) { out.channel = "shop_app"; out.medium = "referral"; }
  else { out.channel = "referral"; out.medium = "referral"; }
  return out;
}
