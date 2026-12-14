// Ad signals: what we may send to Meta and Google. Meilech turns each feed on or off on the
// Ad signals page (signed-in browsers only). Everything starts OFF; with a feed off nothing is sent
// to that platform, though the job still works out the audiences and checks the connections
// so the page can show exactly what would be sent.
import { prisma } from "../db";

export type Feed = "meta_audiences" | "google_audiences" | "google_purchases" | "meta_purchases";
export const FEEDS: Feed[] = ["meta_audiences", "google_audiences", "meta_purchases", "google_purchases"];

export type AdSignalsConfig = {
  feeds: Record<Feed, boolean>;
  /** Audiences to keep in the platforms (keys from segments.ts). */
  segments: string[];
  /** Meta ad accounts that get the audiences; empty = the ones ticked on the Connections page. */
  metaAccounts: string[];
  /** Meta dataset (pixel) that receives our purchases. */
  metaDataset: string;
  /** Google conversion action our purchases go into. Use the tag's own purchase action so Google matches them by transaction id. */
  googleAction: string;
  googleTxid: "id" | "name";
  googleValue: "subtotal" | "total";
  /** Ticked when a feed that needs the platform's customer-list terms is turned on. */
  googleTermsAt?: string;
  updatedAt?: string;
};

export const DEFAULTS: AdSignalsConfig = {
  feeds: { meta_audiences: false, google_audiences: false, google_purchases: false, meta_purchases: false },
  segments: ["big_spenders", "repeat", "lapsed", "close_to_buying", "recent_30d", "buyers_2y"],
  metaAccounts: [],
  metaDataset: "1018497116435738",
  googleAction: "",
  googleTxid: "id",
  googleValue: "subtotal",
};

export const CONFIG_KEY = "ad_signals_config";
/**
 * Starting choices set from the server (env AD_SIGNALS_INIT, JSON of the fields above), used only until
 * the owner first presses Save on the Ad signals page. From then on the page's saved choices win.
 */
function initial(): Partial<AdSignalsConfig> {
  try { return JSON.parse(process.env.AD_SIGNALS_INIT || "{}") as Partial<AdSignalsConfig>; } catch { return {}; }
}

export async function getConfig(): Promise<AdSignalsConfig> {
  const row = await prisma.setting.findUnique({ where: { key: CONFIG_KEY } });
  const v = (row?.value ?? initial()) as Partial<AdSignalsConfig>;
  return { ...DEFAULTS, ...v, feeds: { ...DEFAULTS.feeds, ...(v.feeds ?? {}) } };
}
export async function saveConfig(c: AdSignalsConfig) {
  const value = { ...c, updatedAt: new Date().toISOString() } as object;
  await prisma.setting.upsert({ where: { key: CONFIG_KEY }, create: { key: CONFIG_KEY, value }, update: { value } });
}

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
/** Only the store's own sales channels: marketplace buyers (Temu, Target, TikTok Shop, Faire, Etsy...) often have relay emails and are not Syruvia's customers to target. */
export const AUDIENCE_CHANNELS = () => list(process.env.AD_SIGNALS_CHANNELS || "online_store,shop,facebook_and_instagram,meta_ai_and_muse");

/** Names shown in the ad platforms. Marked as automatic so nobody edits them by hand. */
export const AUDIENCE_PREFIX = "Syruvia auto | ";
export const AUDIENCE_NOTE = "Kept up to date automatically by Syruvia Analytics (analytics.syruvia.com) from store orders. Do not edit by hand: changes are overwritten.";
