// Switches for the tracking set-up, changed on the Tracking page (signed-in browsers only).
// Our own collection (the script on syruvia.com, our server, our database) is always on.
// Shopify signals are switches and start ON: extra ways to recognize a shopper our own script could not name.
// Klaviyo sync starts ON: visits go to Klaviyo; nothing is built in Klaviyo with them.
import { prisma } from "./db";

export const KLAVIYO_FIELDS = [
  { key: "source", label: "Where the visit came from (channel, source, campaign, ad)" },
  { key: "landing", label: "Landing page" },
  { key: "products", label: "Products viewed (names, links, first product image)" },
  { key: "collections", label: "Collections viewed" },
  { key: "searches", label: "Searches on the site" },
  { key: "progress", label: "Added to cart, started checkout, purchased" },
  { key: "engagement", label: "Pages viewed and minutes on site" },
  { key: "device", label: "Device, browser and country" },
] as const;
export type KlaviyoField = (typeof KLAVIYO_FIELDS)[number]["key"];

export type TrackingConfig = {
  /** Recognize a returning shopper whose browser lost our ID by internet address and device (lib/signal-match.ts). */
  signalMatch: boolean;
  /** Use Shopify's browser id (from the Shopify pixel) to find a shopper again after our cookie is gone. */
  shopifyBrowserId: boolean;
  /** Read email, phone and customer from Shopify's checkout webhooks, sent server to server. */
  shopifyCheckouts: boolean;
  /** Join a visitor to the email and customer on their Shopify order; tie orders the script missed to a visitor by email. */
  shopifyOrders: boolean;
  klaviyo: {
    /** Send one "Visited Site" event per visit to profiles Klaviyo already has. */
    sendVisits: boolean;
    /** Ask Klaviyo who clicked an email link (the _kx in the link) to recognize the shopper. */
    recognizeClicks: boolean;
    fields: KlaviyoField[];
    /** How far back to send a shopper's earlier visits once they are recognized. */
    backfillDays: number;
  };
};

export const DEFAULT_CONFIG: TrackingConfig = {
  signalMatch: true,
  shopifyBrowserId: true, shopifyCheckouts: true, shopifyOrders: true,
  klaviyo: { sendVisits: true, recognizeClicks: true, fields: KLAVIYO_FIELDS.map((f) => f.key), backfillDays: 30 },
};
export const BACKFILL_CHOICES = [0, 7, 30, 90];
const KEY = "tracking_config";

/** Merge a stored value over the defaults, dropping anything unknown. */
export function normalizeConfig(v: unknown): TrackingConfig {
  const x = (v ?? {}) as Partial<TrackingConfig> & { klaviyo?: Partial<TrackingConfig["klaviyo"]> };
  const k: Partial<TrackingConfig["klaviyo"]> = x.klaviyo ?? {};
  const flag = (key: "signalMatch" | "shopifyBrowserId" | "shopifyCheckouts" | "shopifyOrders") => (typeof x[key] === "boolean" ? x[key]! : DEFAULT_CONFIG[key]);
  const known = new Set<string>(KLAVIYO_FIELDS.map((f) => f.key));
  return {
    signalMatch: flag("signalMatch"),
    shopifyBrowserId: flag("shopifyBrowserId"),
    shopifyCheckouts: flag("shopifyCheckouts"),
    shopifyOrders: flag("shopifyOrders"),
    klaviyo: {
      sendVisits: typeof k.sendVisits === "boolean" ? k.sendVisits : DEFAULT_CONFIG.klaviyo.sendVisits,
      recognizeClicks: typeof k.recognizeClicks === "boolean" ? k.recognizeClicks : DEFAULT_CONFIG.klaviyo.recognizeClicks,
      fields: Array.isArray(k.fields) ? (k.fields.filter((f) => known.has(f)) as KlaviyoField[]) : DEFAULT_CONFIG.klaviyo.fields,
      backfillDays: BACKFILL_CHOICES.includes(Number(k.backfillDays)) ? Number(k.backfillDays) : DEFAULT_CONFIG.klaviyo.backfillDays,
    },
  };
}

let cache: { at: number; cfg: TrackingConfig } | null = null;
/** Read at most once every 30 seconds per process (the collector asks on every batch). */
export async function trackingConfig(): Promise<TrackingConfig> {
  if (cache && Date.now() - cache.at < 30_000) return cache.cfg;
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const cfg = normalizeConfig(row?.value);
  cache = { at: Date.now(), cfg };
  return cfg;
}

export async function saveTrackingConfig(cfg: TrackingConfig) {
  const value = normalizeConfig(cfg);
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: value as object }, update: { value: value as object } });
  cache = { at: Date.now(), cfg: value };
  return value;
}
