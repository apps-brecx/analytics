// The words shown for a breakdown's values. The database holds short keys ("mobile", "meta_paid"); a key with no entry
// here shows as it is. Every "nothing here" value says why, so no row reads as an empty or broken one.
import { channelLabel } from "../channels";
import { FUNNEL } from "../events";
import { pageType } from "../site/pages";
import { HIDDEN, NONE, NO_VISIT, UNKNOWN } from "./areas";

const BLANK: Record<string, string> = { [NO_VISIT]: "Not from a website visit", [UNKNOWN]: "Not known", [HIDDEN]: "Google keeps it private", unknown: "Not known", "": "Not known", [NONE]: "None" };
export const BLANKS = [NONE, NO_VISIT, UNKNOWN, HIDDEN];
const NONE_OF: Record<string, string> = {
  referrer: "No referrer (typed in, saved link or app)", referrerPage: "No referrer (typed in, saved link or app)", googleSearch: "Not from a Google search",
  utmSource: "No source", utmMedium: "No tag on the link", utmCampaign: "No tag on the link", utmContent: "No tag on the link", utmTerm: "No tag on the link",
  discountCode: "No code", promotion: "No promotion", orderTag: "No tags", sku: "No SKU", landingPage: "Not known", landingType: "Not known", exitPage: "Not known",
};
const title = (s: string) => { const x = s.replace(/_/g, " ").toLowerCase().trim(); return x ? x[0].toUpperCase() + x.slice(1) : s; };
const PLATFORMS: Record<string, string> = { meta: "Meta", google: "Google Ads", tiktok: "TikTok", klaviyo: "Klaviyo", impact: "Impact", snapchat: "Snapchat", microsoft: "Microsoft Ads", pinterest: "Pinterest", "": "No ad platform" };
const platform = (k: string) => PLATFORMS[k] ?? (k.startsWith("manual:") ? channelLabel(k.slice(7)) : title(k));
const ORDINAL: Record<string, string> = { "1": "1st order", "2": "2nd order", "3": "3rd order", "4": "4th order", "5-9": "5th to 9th order", "10+": "10th order or later" };
const SITES: Record<string, string> = {
  "syruvia.com": "syruvia.com (our own site)", "com.google.android.gm": "Gmail app", "com.google.android.googlequicksearchbox": "Google app (Android)",
};
const region = (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; } })();
const country = (k: string) => { if (k === "T1") return "Hidden (Tor browser)"; try { return (/^[A-Z]{2}$/.test(k) && region?.of(k)) || k; } catch { return k; } };
/** Something tied to a platform but not to one campaign, ad set or ad ("google:"), or one we have no name for. */
const under = (what: string, note = "") => (k: string) => {
  const i = k.indexOf(":"), id = k.slice(i + 1);
  if (k.startsWith("manual:")) return `${platform(k.replace(/:$/, ""))} (no ${what}s)`;
  return id ? `${platform(k.slice(0, i))} ${what} ${id.replace(/\+/g, " ")}` : k === ":" ? "Not from an ad" : `${platform(k.slice(0, i))}, ${what} not given${note}`;
};
const from = (m: Record<string, string>) => (k: string) => m[k] ?? title(k);

const LABELS: Record<string, (k: string) => string> = {
  customerType: from({ new: "New customers", returning: "Returning customers" }),
  orderNumber: (k) => ORDINAL[k] ?? k,
  device: from({ mobile: "Phone", desktop: "Computer", tablet: "Tablet" }),
  os: (k) => (k === "iOS" ? "iPhone and iPad (iOS)" : k),
  browser: (k) => (["Facebook", "Instagram", "TikTok"].includes(k) ? `${k} app` : k),
  trafficSource: channelLabel, marketingChannel: channelLabel, platform,
  campaign: under("campaign"), adset: under("ad set"), ad: under("ad"),
  adFormat: from({ share: "Link post", photo: "Photo", image: "Image", video: "Video", carousel: "Carousel", status: "Text post", search: "Search ad", shopping: "Shopping ad", [UNKNOWN]: "Not tied to one ad" }),
  campaignType: from({ PERFORMANCE_MAX: "Performance Max", [UNKNOWN]: "Not given (Meta and others)" }),
  emailType: from({ campaign: "Campaign", flow: "Flow (automatic)", total: "All Shopify Email" }), emailTool: from({ klaviyo: "Klaviyo", shopify: "Shopify Email" }),
  usedDiscount: from({ yes: "With a discount", no: "Full price" }), freeShipping: from({ free: "Free shipping", paid: "Paid shipping" }),
  paymentMethod: from({ shopify_payments: "Shopify Payments", shop_cash: "Shop Cash", gift_card: "Gift card", targetplus: "Target+", manual: "Paid by hand (manual)", paypal: "PayPal" }),
  paymentStatus: title, shippingStatus: from({ FULFILLED: "Shipped", PARTIALLY_FULFILLED: "Partly shipped", UNFULFILLED: "Not shipped yet", FULFILLMENT_NOT_REQUIRED: "Nothing to ship", ON_HOLD: "On hold" }),
  country, referrer: (k) => SITES[k] ?? k,
  landingType: (k) => pageType(k)?.label ?? k, pageType: (k) => pageType(k)?.label ?? k,
  visitorType: from({ first: "First visit", back: "Came back" }),
  furthestStep: (k) => FUNNEL.find((f) => String(f.step) === k)?.label ?? k,
  consent: from({ yes: "Allowed", no: "Not allowed", unknown: "Not asked or not known" }),
};

/** True when a breakdown's values have names of their own, so a search has to look at the names. */
export const hasLabels = (dim: string) => dim in LABELS;
export function valueLabel(dim: string, key: string): string {
  if (key === NONE) return NONE_OF[dim] ?? BLANK[NONE];
  if (key === NO_VISIT) return BLANK[NO_VISIT];
  // A breakdown may say more about its unknowns than "Not known".
  const own = LABELS[dim]?.(key);
  if (own && own !== key && !(key in BLANK && own === title(key))) return own;
  return BLANK[key] ?? own ?? key;
}
/** Every named value of a breakdown with a fixed set of them, for the AI's list. */
export const fixedValues = (dim: string): string[] => FIXED[dim] ?? [];
const FIXED: Record<string, string[]> = {
  customerType: ["new", "returning"], orderNumber: Object.keys(ORDINAL), device: ["mobile", "desktop", "tablet"], platform: ["meta", "google", "tiktok"],
  usedDiscount: ["yes", "no"], freeShipping: ["free", "paid"], visitorType: ["first", "back"], consent: ["yes", "no"], furthestStep: FUNNEL.map((f) => String(f.step)),
  emailType: ["campaign", "flow"], emailTool: ["klaviyo", "shopify"], browser: ["Chrome", "Safari", "Facebook", "Instagram", "TikTok", "Edge", "Firefox"], os: ["iOS", "Android", "Windows", "macOS"],
  landingType: ["home", "product", "collection", "cart", "article", "blog"], pageType: ["home", "product", "collection", "cart", "search", "article", "blog"],
  paymentStatus: ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"], shippingStatus: ["FULFILLED", "PARTIALLY_FULFILLED", "UNFULFILLED"],
};
