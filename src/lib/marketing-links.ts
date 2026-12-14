// One page per marketing channel ("Meta Ads", "Email", "Affiliates"...), and the rules that turn a
// visit's link into "which partner / sender / site" it came from. No database here, so any page or
// component (server or browser) can link to a channel page.
import { channelLabel } from "./channels";

export type ChannelKind = "ads" | "email" | "affiliate" | "referral" | "social" | "search" | "ai" | "shop" | "other_paid" | "direct";

export type ChannelPage = { slug: string; channel: string; label: string; kind: ChannelKind; platform?: string };

export const CHANNEL_PAGES: ChannelPage[] = [
  { slug: "meta", channel: "meta_paid", label: "Meta Ads", kind: "ads", platform: "meta" },
  { slug: "google", channel: "google_paid", label: "Google Ads", kind: "ads", platform: "google" },
  { slug: "tiktok", channel: "tiktok_paid", label: "TikTok Ads", kind: "ads", platform: "tiktok" },
  { slug: "snapchat", channel: "snapchat_paid", label: "Snapchat Ads", kind: "ads", platform: "snapchat" },
  { slug: "microsoft", channel: "microsoft_paid", label: "Microsoft Ads", kind: "ads", platform: "microsoft" },
  { slug: "pinterest", channel: "pinterest_paid", label: "Pinterest Ads", kind: "ads", platform: "pinterest" },
  { slug: "other-paid", channel: "other_paid", label: "Other paid", kind: "other_paid" },
  { slug: "email", channel: "email", label: "Email", kind: "email" },
  { slug: "sms", channel: "sms", label: "SMS", kind: "email" },
  { slug: "affiliates", channel: "affiliate", label: "Affiliates & influencers", kind: "affiliate" },
  { slug: "referral", channel: "referral", label: "Referral sites", kind: "referral" },
  { slug: "organic-social", channel: "organic_social", label: "Organic social", kind: "social" },
  { slug: "organic-search", channel: "organic_search", label: "Organic search", kind: "search" },
  { slug: "ai", channel: "ai_assistant", label: "AI assistants", kind: "ai" },
  { slug: "shop-app", channel: "shop_app", label: "Shop app", kind: "shop" },
  { slug: "direct", channel: "direct", label: "Direct", kind: "direct" },
];

const BY_SLUG = new Map(CHANNEL_PAGES.map((p) => [p.slug, p]));
const BY_CHANNEL = new Map(CHANNEL_PAGES.map((p) => [p.channel, p]));
const PLATFORM_CHANNEL: Record<string, string> = { meta: "meta_paid", google: "google_paid", tiktok: "tiktok_paid", klaviyo: "email", impact: "affiliate" };

export const pageBySlug = (slug: string) => BY_SLUG.get(slug) ?? null;
export const pageByChannel = (channel: string | null | undefined) => (channel ? BY_CHANNEL.get(channel) ?? null : null);

/** Link to a marketing channel's page ("meta_paid" or a platform name like "meta"), keeping the page's filters (`keep` = "?range=..."). */
export function channelHref(channelOrPlatform: string | null | undefined, keep = ""): string | null {
  const p = pageByChannel(channelOrPlatform) ?? pageByChannel(PLATFORM_CHANNEL[channelOrPlatform ?? ""]);
  return p ? `/marketing/${p.slug}${keep}` : null;
}

/** Same page, narrowed to one source (a partner, a sender's campaign, a site). */
export function sourceHref(channel: string, key: string, keep = ""): string | null {
  const base = channelHref(channel, keep);
  if (!base) return null;
  return `${base}${base.includes("?") ? "&" : "?"}src=${encodeURIComponent(key)}`;
}

export const pageLabel = (channel: string) => pageByChannel(channel)?.label ?? channelLabel(channel);

// ------------------------------------------------------------ where a visit came from

/** One visit as we know it: from our pixel (session + its first page) or from Shopify's visit record. */
export type Visit = {
  at: Date;
  url: string | null;      // full landing URL when known
  ref: string | null;      // referrer
  source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null;
  from: "pixel" | "shopify";
  sessionId?: string | null;
};

export type Source = { key: string; label: string; group?: string; note?: string };

const SENDERS: Record<string, string> = {
  shopify_email: "Shopify Email", klaviyo: "Klaviyo", judgeme: "Judge.me", "judge.me": "Judge.me", vip: "VIP list", newsletter: "Newsletter",
  wholesalehq: "WholesaleHQ", attentive: "Attentive", postscript: "Postscript", omnisend: "Omnisend", mailchimp: "Mailchimp", email: "Email (no sender tag)",
  "com.google.android.gm": "Gmail app (no tags)", "mail.google.com": "Gmail (no tags)",
};
const SITE_NAMES: Record<string, string> = {
  "facebook.com": "Facebook", "m.facebook.com": "Facebook", "l.facebook.com": "Facebook", "lm.facebook.com": "Facebook", facebook: "Facebook", fb: "Facebook",
  "instagram.com": "Instagram", "l.instagram.com": "Instagram", instagram: "Instagram", ig: "Instagram", igshopping: "Instagram Shopping",
  "tiktok.com": "TikTok", tiktok: "TikTok", "pinterest.com": "Pinterest", pinterest: "Pinterest", "youtube.com": "YouTube", youtube: "YouTube",
  "reddit.com": "Reddit", "x.com": "X", "t.co": "X", "threads.net": "Threads", "linktr.ee": "Linktree", "beacons.ai": "Beacons",
  "google.com": "Google", google: "Google", "bing.com": "Bing", bing: "Bing", "duckduckgo.com": "DuckDuckGo", "yahoo.com": "Yahoo", "search.yahoo.com": "Yahoo", "ecosia.org": "Ecosia", "search.brave.com": "Brave",
  "chatgpt.com": "ChatGPT", "chat.openai.com": "ChatGPT", "perplexity.ai": "Perplexity", "gemini.google.com": "Gemini", "copilot.microsoft.com": "Copilot", "claude.ai": "Claude", "meta.ai": "Meta AI",
};

function params(url: string | null): URLSearchParams {
  if (!url) return new URLSearchParams();
  try { return new URL(url).searchParams; } catch { return new URLSearchParams(); }
}
/** Last value of a parameter (ad platforms append theirs after the link's own). */
const last = (q: URLSearchParams, k: string) => { const all = q.getAll(k).filter(Boolean); return all.length ? all[all.length - 1] : null; };

export function hostOf(u: string | null | undefined): string | null {
  if (!u) return null;
  try { return new URL(u.includes("://") ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
}
export function pathOf(u: string | null | undefined): string | null {
  if (!u) return null;
  try { return new URL(u).pathname; } catch { return u.startsWith("/") ? u.split("?")[0] : null; }
}
const tidy = (s: string | null | undefined) => (s ? s.replace(/\+/g, " ").trim() : "");
const siteName = (h: string | null) => (h ? SITE_NAMES[h] ?? SITE_NAMES[h.replace(/^(m|l|lm|mobile)\./, "")] ?? h : null);

/** Shopify Email and Klaviyo add the message id after the name: "Black Friday deals_196005789980". */
export function emailCampaignName(campaign: string | null | undefined): string {
  return tidy(campaign).replace(/[_ ]\(?\d{9,}\)?$/, "").replace(/\s*\([0-9A-Z]{20,}\)$/, "") || "(no campaign name)";
}

/** Which partner, sender or site a visit came from, for the given marketing channel. */
export function sourceOf(channel: string, v: Visit | null, names: Record<string, string> = {}): Source {
  if (!v) return { key: "unknown", label: "Visit not found", note: "No visit from this channel was found before the order (it was credited from Shopify's record or an older visit)." };
  const q = params(v.url);
  const src = (v.source ?? last(q, "utm_source") ?? "").toLowerCase();
  const camp = v.campaign ?? last(q, "utm_campaign");
  const refHost = hostOf(v.ref);
  switch (channel) {
    case "affiliate": {
      const irpid = last(q, "irpid");
      if (irpid) {
        const ownAd = q.get("gclid") || q.get("gad_source") || q.get("gbraid");
        const site = refHost && !/syruvia\.com$|myshopify\.com$/.test(refHost) ? refHost : null;
        return { key: `impact:${irpid}`, label: names[`impact:${irpid}`] ?? `Impact partner ${irpid}`, group: "Impact", note: ownAd ? "Came through the partner's own Google ad" : site ? `From ${site}` : undefined };
      }
      if (src === "sipfluence") return { key: `sipfluence:${tidy(camp).toUpperCase() || "?"}`, label: `Sipfluence: ${tidy(camp) || "no creator tag"}`, group: "Sipfluence" };
      if (/^referralcandy/.test(tidy(camp)) || refHost === "go.referralcandy.com") return { key: "referralcandy", label: "ReferralCandy (customer referrals)", group: "ReferralCandy" };
      if (src === "affiliate" || (v.medium ?? "") === "impact") {
        // Shopify's visit record keeps only the UTM tags, not Impact's partner number. The page the
        // shopper came from still says a lot: a coupon site, or a search ad the partner ran.
        const site = refHost && !/syruvia\.com$|myshopify\.com$|shop\.app$/.test(refHost) ? refHost : null;
        const search = site && /(^|\.)(google|bing|yahoo|duckduckgo|ecosia|brave)\./.test(site);
        return {
          key: `impact:?:${site ?? "none"}`, label: site ? `Impact partner via ${siteName(site) ?? site}${search ? " search" : ""}` : "Impact partner (no site recorded)", group: "Impact",
          note: search ? "Partner number not recorded; came from a search result or the partner's search ad" : "Partner number not recorded (only our tracking sees it)",
        };
      }
      const s = src || refHost || "unknown";
      return { key: `src:${s}${camp ? `:${tidy(camp)}` : ""}`, label: `${s}${camp ? `: ${tidy(camp)}` : ""}`, group: s };
    }
    case "email":
    case "sms": {
      const sender = SENDERS[src] ?? (src ? src : refHost ? SENDERS[refHost] ?? refHost : "Unknown sender");
      const name = emailCampaignName(camp);
      return { key: `${sender}|${name}`, label: name, group: sender };
    }
    case "referral": {
      const h = refHost && !/syruvia\.com$|myshopify\.com$/.test(refHost) ? refHost : src || "unknown";
      return { key: h, label: h, note: v.url ? pathOf(v.url) ?? undefined : undefined };
    }
    case "organic_social": case "organic_search": case "ai_assistant": {
      const h = siteName(refHost) ?? siteName(src) ?? (src || "Unknown");
      const how = channel === "organic_social" && v.medium ? v.medium : undefined;
      return { key: h, label: h, note: how };
    }
    case "other_paid": {
      const s = src || refHost || "unknown";
      return { key: `${s}|${tidy(camp)}`, label: tidy(camp) || "(no campaign name)", group: s };
    }
    case "shop_app": return { key: "shop", label: "Shop app" };
    case "direct": { const p = pathOf(v.url) ?? "/"; return { key: p, label: p, note: "Landing page" }; }
    default: return { key: tidy(camp) || src || "unknown", label: tidy(camp) || src || "unknown" };
  }
}

/** Ad ids that a link carries beyond what the touchpoint stored: Google's ad group (utm_content) and ad (tw_adid), Meta's adset_id/ad_id. */
export function adIdsFromUrl(platform: string | null | undefined, url: string | null): { adsetId: string | null; adId: string | null } {
  const q = params(url);
  if (platform === "google") {
    const content = last(q, "utm_content");
    return { adsetId: last(q, "adset_id") ?? (content && /^\d{6,}$/.test(content) ? content : null), adId: last(q, "ad_id") ?? last(q, "tw_adid") };
  }
  return { adsetId: last(q, "adset_id") ?? last(q, "utm_adset_id"), adId: last(q, "ad_id") ?? last(q, "utm_ad_id") };
}

/** Lower-case, "+"-decoded name used to match a campaign named in a link to the platform's campaign. */
export const nameKey = (s: string | null | undefined) => tidy(s).toLowerCase().replace(/\s+/g, " ");
