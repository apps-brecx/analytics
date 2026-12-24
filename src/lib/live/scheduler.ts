// The live sync. Runs inside the always-on web service (no extra Render
// service): Shopify pushes orders to the webhook; everything that has no push
// is asked for on a short timer here. The Render cron jobs stay as the safety
// net and do the heavy work (history loads, the full re-cost, refitting the
// attribution model).
import { fillTouchpoints } from "../touchpoints";
import { markKnownTeamVisits } from "../internal-traffic";
import { pruneSignals } from "../signal-match";
import { nameEmailClicks } from "../shopify-email-clicks";
import { backfillBotScores, rescoreVisits } from "../bot-score";
import { prisma } from "../db";
import { googleCreds, hubCreds, impactCreds, metaCreds, tiktokCreds, veeqoKey } from "../connect/creds";
import { syncImpact } from "../integrations/impact";
import { syncShopifySpend } from "../integrations/shopify-spend";
import { syncShopifyEmail } from "../integrations/shopify-email";
import { getConn } from "../connect/store";
import { syncGoogle } from "../integrations/google";
import { claimGooglePull } from "../integrations/google-quota";
import { syncKlaviyo } from "../integrations/klaviyo";
import { metaUsagePct, syncMeta } from "../integrations/meta";
import { fillOrderVisits, syncOrders, syncProducts } from "../integrations/shopify";
import { syncTikTok } from "../integrations/tiktok";
import { veeqoHistory, veeqoRecent, veeqoSince } from "../integrations/veeqo";
import { attributeOrders } from "../jobs/attribution";
import { addDayKey, todayKey } from "../tz";
import { liveCosts } from "./costs";
import { backfillOrderLinks, finishOrder, linkCheckoutOrders, linkOrderVisits } from "./order";
import { klaviyoVisits } from "../integrations/klaviyo-visits";
import { live } from "./state";
import { ensureWebhooks } from "./webhooks";
import { searchIndexPass } from "../search-index";
import { syncContacts } from "../integrations/shopify-contacts";
import { runAdSignals } from "../adsignals/run";
import { refreshLift } from "../lift/platforms";
import { reorderStats } from "../reorder";
import { ltvCustomers } from "../ltv";
import { checkSiteTag } from "../site-tag";
import { syncShopifyCheckouts } from "../shopify-checkouts";
import { syncGoogleSearches } from "../integrations/google-searches";
import { computeVisitSearches } from "../site/visit-search";

const MIN = 60_000;
const every = (name: string, fallbackMin: number) => (Number(process.env[`LIVE_${name}_MIN`]) || fallbackMin) * MIN;

type Task = { name: string; everyMs: number; firstMs: number; run: () => Promise<unknown> };

async function reconcileOrders() {
  // Leave the first history load to the cron job. (A re-read of every order runs there too, with its own place marker.)
  const st = await prisma.syncStatus.findUnique({ where: { source: "shopify-orders" } });
  if (!st?.cursor || Date.now() - new Date(st.cursor).getTime() > 86_400_000) return { skipped: "left to the scheduled job" };
  const got = new Map<string, string>();
  const n = await syncOrders({ max: 500, onOrder: (id, updatedAt) => { got.set(id, updatedAt); } });
  let finished = 0;
  for (const [id, updatedAt] of got) {
    // Skip an order the webhook did moments ago, and the newest order, which every check
    // reads again (the query is "updated at or after the last one seen") without it having changed.
    if (live.seen.get(id) !== updatedAt && Date.now() - (live.recent.get(id) ?? 0) > 180_000) { await finishOrder(id); finished++; }
    live.seen.set(id, updatedAt);
  }
  if (live.seen.size > 5000) live.seen.clear();
  return { orders: n, finished };
}

let googleListTried = 0;
async function adsToday() {
  const to = todayKey(), from = addDayKey(to, -1); // yesterday too: ad accounts can sit in another time zone
  const out: Record<string, unknown> = {};
  const m = await metaCreds();
  if (m.token && m.accounts.length) {
    if (metaUsagePct() >= 75) out.meta = `held off: ${metaUsagePct()}% of Meta's rate limit used`;
    else out.meta = await syncMeta(from, to, { light: true }).catch((e) => (e as Error).message);
  }
  let g = await googleCreds();
  // Signed in but no ad accounts listed yet (Google had not approved the app at sign-in): ask again
  // every 15 minutes, so the accounts appear on their own once Google's approval lands.
  if (g.refreshToken && !g.customerIds.length && Date.now() - googleListTried > 15 * MIN) {
    googleListTried = Date.now();
    const { refreshAccounts } = await import("../connect/providers");
    await refreshAccounts("google");
    g = await googleCreds();
    if (!g.customerIds.length) out.google = `no ad accounts yet: ${(await getConn("google")).meta.check?.message ?? "not checked"}`;
  }
  if (g.refreshToken && g.customerIds.length) {
    // Google allows a fixed number of reads a day: every 10 minutes fits, and it slows down by itself if other jobs use more.
    const turn = await claimGooglePull(g.customerIds.length);
    out.google = turn.ok ? await syncGoogle(from, to, { light: true }).catch((e) => (e as Error).message) : `not due (every ${turn.everyMin} min)`;
  }
  const t = await tiktokCreds();
  if (t.token && t.advertiserIds.length) out.tiktok = await syncTikTok(from, to).catch((e) => (e as Error).message);
  return out;
}

/** Impact commissions for the last 7 days (the hourly job re-reads 60 days and loads the history once). */
async function impact() {
  const c = await impactCreds();
  if (!c.sid || !c.token) return { skipped: "Impact is not connected" };
  return syncImpact(addDayKey(todayKey(), -6), todayKey());
}

async function klaviyo() {
  const c = await getConn("klaviyo");
  if (!c.secrets.refreshToken && !c.secrets.apiKey && !process.env.KLAVIYO_API_KEY) return { skipped: "Klaviyo is not connected" };
  return syncKlaviyo(addDayKey(todayKey(), -30), todayKey());
}

let productsSince = new Date(Date.now() - 60 * MIN).toISOString();
async function products() {
  const started = new Date(Date.now() - MIN).toISOString();
  const n = await syncProducts({ since: productsSince });
  productsSince = started;
  return { products: n };
}

async function costs() {
  const h = await hubCreds();
  if (!h.url || !h.apiKey) return { skipped: "Inventory Hub is not connected" };
  return liveCosts();
}

/** Label prices from Veeqo: the 24-month first load in 4-minute steps, then whatever Veeqo changed since the last look. */
async function veeqo() {
  if (!(await veeqoKey())) return { skipped: "Veeqo is not connected" };
  let changed: string[], out: Record<string, unknown>;
  if (!(await prisma.setting.findUnique({ where: { key: "veeqo_history_loaded" } }))) {
    const h = await veeqoHistory({ budgetMs: 4 * MIN });
    changed = h.changed.slice(0, 3000); // a bigger restatement is picked up by the scheduled attribution run
    out = { history: h.done ? "loaded" : `page ${h.page}${h.pages ? ` of ${h.pages}` : ""}`, costsChanged: h.changed.length };
  } else {
    const r = await veeqoRecent(await veeqoSince());
    changed = r.changed;
    out = { orders: r.orders, labels: r.labels, costsChanged: r.changed.length };
  }
  // Profit per channel follows the cost: re-credit the orders whose cost moved.
  for (let i = 0; i < changed.length; i += 200) await attributeOrders(changed.slice(i, i + 200));
  return out;
}

/**
 * Shopify's record of the first visit (with its UTM tags) for every customer's first order, all the way back:
 * lifetime value by source reads where each customer came from. One minute at a time until done, then a no-op.
 */
async function firstVisits() {
  if (await prisma.setting.findUnique({ where: { key: "first_visits_filled" } })) return { skipped: "done" };
  const filled = await fillOrderVisits({ days: 3650, budgetMs: 60_000, countsBudgetMs: 0, firstOnly: true });
  if (!filled) await prisma.setting.upsert({ where: { key: "first_visits_filled" }, create: { key: "first_visits_filled", value: new Date().toISOString() }, update: {} });
  return { filled };
}

/**
 * Works out the two heaviest customer reports (reorder timing, lifetime value) for the default sales channels
 * just after their 15-minute memory runs out, so a customer page or the LTV page rarely waits several seconds
 * for them. Same figures as before; they are only ready sooner.
 */
async function warmReports() {
  const channels = (await prisma.salesChannel.findMany({ where: { included: true }, select: { key: true } })).map((c) => c.key);
  if (!channels.length) return { skipped: "no channels included" };
  const t0 = Date.now();
  const r = await reorderStats(channels);
  const t1 = Date.now();
  const l = await ltvCustomers(channels);
  return { reorderProducts: r.length, reorderMs: t1 - t0, ltvCustomers: l.length, ltvMs: Date.now() - t1 };
}

/**
 * What each Google visitor searched: the last 3 days of Google Ads clicks and search terms, Google
 * Analytics' ad searches and Search Console (all fill in late, so they are read again), then the match
 * for every Google visit of the last 5 days. Each source's first good run also goes back to when our
 * tracking began (Dec 9), so older visits get their search too.
 */
const TRACKING_BEGAN = "2026-12-09";
async function googleSearches() {
  const to = todayKey(), recent = addDayKey(to, -2);
  const row = await prisma.setting.findUnique({ where: { key: "google_searches_backfill" } });
  const done = ((row?.value ?? {}) as Record<string, string>);
  // "ads_v2": clicks also keep the ad clicked (Dec 20), so the clicks since Dec 9 are read once more.
  const mark = { ads: "ads_v2", analytics: "analytics", console: "console" } as const;
  const range = (k: keyof typeof mark) => ({ from: done[mark[k]] ? recent : TRACKING_BEGAN, to });
  const sync = await syncGoogleSearches({ ads: range("ads"), analytics: range("analytics"), console: range("console") });
  const firstTime = (["ads", "analytics", "console"] as const).filter((k) => sync[k].ok && !done[mark[k]]);
  const match = await computeVisitSearches(firstTime.length ? TRACKING_BEGAN : addDayKey(to, -4), to);
  if (firstTime.length) {
    const value = { ...done, ...Object.fromEntries(firstTime.map((k) => [mark[k], new Date().toISOString()])) };
    await prisma.setting.upsert({ where: { key: "google_searches_backfill" }, create: { key: "google_searches_backfill", value }, update: { value } });
  }
  const say = (p: { ok: boolean; rows?: number; note?: string }) => (p.ok ? p.rows : p.note?.slice(0, 100));
  return { ads: say(sync.ads), analytics: say(sync.analytics), console: say(sync.console), ...match };
}

const TASKS: Task[] = [
  { name: "webhooks", everyMs: 360 * MIN, firstMs: 15_000, run: ensureWebhooks },
  { name: "costs", everyMs: every("COSTS", 5), firstMs: 30_000, run: costs },
  { name: "orders", everyMs: every("ORDERS", 2), firstMs: 45_000, run: reconcileOrders },
  { name: "ads", everyMs: every("ADS", 5), firstMs: 75_000, run: adsToday },
  { name: "products", everyMs: every("PRODUCTS", 5), firstMs: 105_000, run: products },
  { name: "klaviyo", everyMs: every("KLAVIYO", 15), firstMs: 135_000, run: klaviyo },
  { name: "veeqo", everyMs: every("VEEQO", 5), firstMs: 165_000, run: veeqo },
  { name: "impact", everyMs: every("IMPACT", 30), firstMs: 255_000, run: impact },
  // What Shopify bills for Shop Campaigns and Shopify Email, by day (part of ad spend and profit).
  { name: "shopify-spend", everyMs: every("SHOPIFY_SPEND", 60), firstMs: 270_000, run: syncShopifySpend },
  // Shopify Email's sends, opens and clicks by day, and how many people are on the email and text lists.
  { name: "shopify-email", everyMs: every("SHOPIFY_EMAIL", 60), firstMs: 330_000, run: syncShopifyEmail },
  { name: "identity-backfill", everyMs: 30 * MIN, firstMs: 195_000, run: () => backfillOrderLinks() },
  { name: "checkout-links", everyMs: 10 * MIN, firstMs: 210_000, run: async () => ({ ...(await linkCheckoutOrders()), visits: await linkOrderVisits() }) },
  // Every counted visit has its source in attribution; one that was missed is added and its orders are credited again.
  { name: "visit-sources", everyMs: 10 * MIN, firstMs: 120_000, run: () => fillTouchpoints({ onOrders: async (ids) => { for (let i = 0; i < ids.length; i += 100) await attributeOrders(ids.slice(i, i + 100)); } }) },
  // Shopify's abandoned checkouts, tied to our visits (links and codes on a visit page).
  { name: "shopify-checkouts", everyMs: every("SHOPIFY_CHECKOUTS", 10), firstMs: 240_000, run: () => syncShopifyCheckouts() },
  // the team's own visits we can recognise without an address (team emails, theme editor, previews, admin)
  { name: "team-visits", everyMs: every("TEAM_VISITS", 60), firstMs: 300_000, run: () => markKnownTeamVisits() },
  // Who clicked a Shopify email: Shopify's own list of clicks, matched to the visit by the second (lib/shopify-email-clicks.ts)
  { name: "email-clicks", everyMs: 2 * MIN, firstMs: 285_000, run: () => nameEmailClicks() },
  // connections older than 60 days are forgotten (lib/signal-match.ts)
  { name: "match-prune", everyMs: 360 * MIN, firstMs: 12 * MIN, run: () => pruneSignals() },
  // How likely each visit is a bot (lib/bot-score.ts); likely bots are left out of every number and recording.
  // The first run scores every visit since tracking began, once.
  { name: "bot-score", everyMs: every("BOT_SCORE", 5), firstMs: 90_000, run: async () => ({ ...(await backfillBotScores()), ...(await rescoreVisits()) }) },
  { name: "klaviyo-visits", everyMs: every("KLAVIYO_VISITS", 15), firstMs: 225_000, run: klaviyoVisits },
  // Custom reports: scheduled emails (sent once their hour comes, store time) and alerts on report numbers.
  { name: "report-emails", everyMs: 5 * MIN, firstMs: 150_000, run: async () => (await import("../reports/send")).sendDueReports() },
  { name: "report-alerts", everyMs: 30 * MIN, firstMs: 330_000, run: async () => (await import("../reports/send")).checkAlerts() },
  { name: "search-index", everyMs: every("SEARCH", 5), firstMs: 20_000, run: () => searchIndexPass() },
  { name: "contacts", everyMs: every("CONTACTS", 5), firstMs: 40_000, run: () => syncContacts() },
  { name: "first-visits", everyMs: every("FIRST_VISITS", 5), firstMs: 195_000, run: firstVisits },
  { name: "warm-reports", everyMs: 15 * MIN + 20_000, firstMs: 60_000, run: warmReports },
  // Website orders saved before Shopify finished their visit record: fill in where the shopper came from and
  // which order it is for the customer as soon as Shopify has it, then re-credit those orders.
  { name: "order-journeys", everyMs: every("ORDER_JOURNEYS", 5), firstMs: 50_000, run: () => fillOrderVisits({ days: 3, budgetMs: 60_000, countsBudgetMs: 0, onFilled: (ids) => attributeOrders(ids) }) },
  // What each Google visitor searched (visit page, recordings, visitor lists).
  { name: "google-searches", everyMs: every("GOOGLE_SEARCHES", 30), firstMs: 6 * MIN, run: googleSearches },
  // Opens syruvia.com like a shopper and confirms our tracking line is on the live theme (alert on every page if not).
  { name: "site-tag", everyMs: every("SITE_TAG", 10), firstMs: 35_000, run: checkSiteTag },
  // Checks the platforms and works out the audiences every hour; sends only the feeds switched on (Ad signals page).
  { name: "ad-signals", everyMs: every("AD_SIGNALS", 60), firstMs: 10 * MIN, run: () => runAdSignals() },
  // Reads back what Meta, Google and Klaviyo report about what we sent (What tracking added page). Read-only.
  { name: "tracking-lift", everyMs: every("TRACKING_LIFT", 60), firstMs: 20 * MIN, run: async () => { const r = await refreshLift(); return { meta: r.meta.length, google: r.google.length, batches: r.googleBatches.length, errors: r.errors }; } },
];

/** How each live task last went, kept in Setting "live_tasks" so the hourly checks can tell a task that stopped or keeps failing. */
export type TaskHealth = { everyMin: number; lastStart: string; lastOk: string | null; lastError: string | null; lastErrorAt: string | null; failsInRow: number; stuck?: string };
const health: Record<string, TaskHealth> = {};
let healthSaved = 0;
async function saveHealth(force = false) {
  // One write a minute at most: every task shares this one row.
  if (!force && Date.now() - healthSaved < MIN) return;
  healthSaved = Date.now();
  const value = { at: new Date().toISOString(), tasks: health };
  await prisma.setting.upsert({ where: { key: "live_tasks" }, create: { key: "live_tasks", value }, update: { value } }).catch(() => {});
}

/** A run that has not finished after this long is treated as stuck, so the task starts again instead of stopping for good. */
export const stuckAfterMs = (everyMs: number) => Math.max(30 * MIN, 4 * everyMs);

async function runTask(t: Task) {
  const began = live.running.get(t.name);
  if (began !== undefined) {
    if (Date.now() - began < stuckAfterMs(t.everyMs)) return; // the last run is still going
    // A call that never answered (a platform that hangs) used to stop this task until the next restart.
    console.error(`[live] ${t.name} stuck for ${Math.round((Date.now() - began) / MIN)} min; starting a new run`);
    (health[t.name] ??= { everyMin: Math.round(t.everyMs / MIN), lastStart: "", lastOk: null, lastError: null, lastErrorAt: null, failsInRow: 0 }).stuck = new Date().toISOString();
  }
  const t0 = Date.now();
  live.running.set(t.name, t0);
  const h = (health[t.name] ??= { everyMin: Math.round(t.everyMs / MIN), lastStart: "", lastOk: null, lastError: null, lastErrorAt: null, failsInRow: 0 });
  h.lastStart = new Date(t0).toISOString();
  try {
    const r = await t.run();
    console.log(`[live] ${t.name} ${Date.now() - t0}ms ${JSON.stringify(r)?.slice(0, 300)}`);
    h.lastOk = new Date().toISOString(); h.failsInRow = 0; delete h.stuck;
  } catch (e) {
    console.error(`[live] ${t.name} failed after ${Date.now() - t0}ms: ${(e as Error).message}`);
    h.lastError = String((e as Error).message).slice(0, 300); h.lastErrorAt = new Date().toISOString(); h.failsInRow++;
  } finally {
    // Only clear the mark this run set (a stuck run that finishes late must not clear a newer run's mark).
    if (live.running.get(t.name) === t0) live.running.delete(t.name);
    await saveHealth(h.failsInRow === 1);
  }
}

/** Start the timers once per process. LIVE_SYNC=off turns it all off; outside production it is off unless LIVE_SYNC=on. */
export function startLiveSync() {
  const flag = (process.env.LIVE_SYNC || "").toLowerCase();
  const on = flag === "on" || (flag !== "off" && process.env.NODE_ENV === "production");
  if (!on || live.started) return false;
  live.started = true;
  for (const t of TASKS) setTimeout(() => { void runTask(t); setInterval(() => void runTask(t), t.everyMs); }, t.firstMs);
  console.log(`[live] started: ${TASKS.map((t) => `${t.name} every ${Math.round(t.everyMs / MIN)} min`).join(", ")}`);
  return true;
}
