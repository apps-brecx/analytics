// Every scheduled job, its cadence and how to run it. scripts/run.ts runs one
// by name; the Render cron services call `npm run job -- <name>`.
import { runAttribution } from "./attribution";
import { runInsights, runNightlyInsights } from "./insights";
import { applyCosts } from "../costs";
import { fillFaireFees, fillOrderPromos, rebuildCustomers, refreshCostQuantities, shopifyGql, shopifySessionsByDay, syncOrders, syncProducts, syncTemplates } from "../integrations/shopify";
import { syncPayoutFees } from "../integrations/shopify-payouts";
import { syncMeta, syncMetaHourly } from "../integrations/meta";
import { syncGoogle, syncGoogleHourly } from "../integrations/google";
import { syncTikTok } from "../integrations/tiktok";
import { syncImpact } from "../integrations/impact";
import { impactCreds } from "../connect/creds";
import { syncKlaviyo } from "../integrations/klaviyo";
import { prisma } from "../db";
import { backfillUnitCosts, catchUpUnitCosts, syncShippingCosts, syncUnitCosts } from "../integrations/inventoryHub";
import { veeqoKey } from "../connect/creds";
import { veeqoHistory, veeqoRecent } from "../integrations/veeqo";
import { runFbmInvoices } from "../integrations/fbmInvoices";
import { attributeOrders } from "./attribution";
import { addDayKey, todayKey } from "../tz";
import { pruneBotEvents, pruneReplays } from "../site/replay";
import { rescoreVisits } from "../bot-score";

async function rescoreAll() {
  let scored = 0, changed = 0, bots = 0;
  for (let d = Date.UTC(2026, 11, 9); d < Date.now(); d += 86_400_000) {
    const r = await rescoreVisits({ from: new Date(d), to: new Date(d + 86_400_000), all: true });
    scored += r.scored; changed += r.changed; bots += r.bots;
  }
  return { scored, changed, bots };
}
import { searchIndexPass } from "../search-index";
import { syncContacts } from "../integrations/shopify-contacts";
import { runChecks } from "../verify";
import { fillBundleParts } from "../repair";
import { runAdSignals } from "../adsignals/run";
import { refreshLift } from "../lift/platforms";

/** Meta's and Google's spend by hour for the past months, 30 days at a time. */
async function hourlyHistory(months: number) {
  const to = todayKey(); const out: Record<string, unknown> = {};
  for (const [name, fn] of [["meta", syncMetaHourly], ["google", syncGoogleHourly]] as const) {
    let hours = 0; const errors: string[] = [];
    for (let start = addDayKey(to, -months * 30); start <= to; start = addDayKey(start, 30)) {
      const end = addDayKey(start, 29) < to ? addDayKey(start, 29) : to;
      try { hours += await fn(start, end); } catch (e) { errors.push(`${start}: ${(e as Error).message.slice(0, 200)}`); }
    }
    out[name] = errors.length ? { hours, errors: errors.slice(0, 5) } : hours;
  }
  return out;
}

// meta v2: accounts on another time zone are stored by store days (added up from Meta's hours).
// google v3: each ad and Performance Max asset group under the ad group / campaign totals.
const HISTORY_VERSION: Record<string, number> = { google: 3, meta: 2 };

export const JOBS = {
  "shopify-orders": { every: "every 15 min, safety net behind the webhooks", run: async (a: string[]) => { const n = await syncOrders({ since: a[0] }); await rebuildCustomers(); await applyCosts({ syncedAt: { gte: new Date(Date.now() - 3_600_000) } });
    const sc = await shopifyGql<{ currentAppInstallation: { accessScopes: { handle: string }[] } }>("{ currentAppInstallation { accessScopes { handle } } }").then((d) => d.currentAppInstallation.accessScopes.map((x) => x.handle).join(",")).catch((e) => `scopes? ${(e as Error).message}`);
    // Once Shopify grants full order history, load everything older than the 60-day window, once.
    let history: number | undefined;
    if (sc.includes("read_all_orders") && !(await prisma.setting.findUnique({ where: { key: "orders_history_loaded" } }))) {
      history = await syncOrders({ since: "2019-01-01T00:00:00Z" });
      await rebuildCustomers(); await applyCosts();
      await prisma.setting.create({ data: { key: "orders_history_loaded", value: true } });
    }
    return { orders: n, scopes: sc, ...(history !== undefined ? { history } : {}) }; } },
  "shopify-products": { every: "hourly", run: async () => ({ products: await syncProducts(), templates: await syncTemplates() }) },
  "costs-hub": { every: "hourly", run: async () => {
    const c = await syncUnitCosts();
    // First successful runs after Inventory Hub connects: load 24 months of history once, in steps
    // that each save their progress, so a run that is cut short picks up where it stopped.
    const has = async (key: string) => !!(await prisma.setting.findUnique({ where: { key } }));
    const mark = (key: string, value: string | boolean = true) => prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    if (!(await has("costs_history_loaded"))) {
      if (!(await has("costs_unit_history"))) { await backfillUnitCosts(24); await mark("costs_unit_history"); }
      const applied = await applyCosts();
      await mark("costs_history_loaded");
      return { ...c, history: { ordersCosted: applied } };
    }
    if (!(await has("ship_history_loaded"))) {
      const to = todayKey();
      const cur = await prisma.setting.findUnique({ where: { key: "ship_history_cursor" } });
      let matched = 0;
      for (let a = typeof cur?.value === "string" ? cur.value : addDayKey(to, -730); a <= to; a = addDayKey(a, 7)) {
        matched += await syncShippingCosts(a, addDayKey(a, 6) < to ? addDayKey(a, 6) : to);
        await mark("ship_history_cursor", addDayKey(a, 7));
      }
      await applyCosts();
      await mark("ship_history_loaded");
      return { ...c, history: { shippingMatched: matched } };
    }
    const daysReadAgain = await catchUpUnitCosts();
    const s = await syncShippingCosts(addDayKey(todayKey(), -30), todayKey());
    return { ...c, daysReadAgain, shippingMatched: s };
  } },
  // Label prices straight from Veeqo. The first run loads 24 months in steps that save their place;
  // after that each run re-reads the orders Veeqo changed in the last 3 days (the live sync reads the last minutes).
  veeqo: { every: "hourly, and every 5 min inside the web service", run: async () => {
    if (!(await veeqoKey())) return { skipped: "Veeqo is not connected" };
    if (!(await prisma.setting.findUnique({ where: { key: "veeqo_history_loaded" } }))) {
      // The web service loads the history in steps too; don't run beside it.
      const cur = await prisma.setting.findUnique({ where: { key: "veeqo_history_cursor" } });
      if (cur && Date.now() - cur.updatedAt.getTime() < 120_000) return { skipped: "history is loading in the web service" };
      const h = await veeqoHistory({ budgetMs: 25 * 60_000 });
      for (let i = 0; i < h.changed.length && i < 3000; i += 200) await attributeOrders(h.changed.slice(i, i + 200));
      return { history: h.done ? "loaded" : `page ${h.page}${h.pages ? ` of ${h.pages}` : ""}`, costsChanged: h.changed.length };
    }
    const r = await veeqoRecent(new Date(Date.now() - 3 * 86_400_000));
    for (let i = 0; i < r.changed.length; i += 200) await attributeOrders(r.changed.slice(i, i + 200));
    return { orders: r.orders, labels: r.labels, costsChanged: r.changed.length };
  } },
  // What UPS, Amazon Shipping and USPS actually billed, from the invoices saved in FBM (through Inventory Hub).
  "fbm-invoices": { every: "hourly", run: async () => runFbmInvoices() },
  "costs-backfill": { every: "manual", run: async (a: string[]) => { await backfillUnitCosts(Number(a[0]) || 24); return { ok: true }; } },
  // Hourly in sa-hourly. Before costing, finish reading Faire's fees for Faire orders stored before they were read (once, then a no-op).
  "costs-apply": { every: "hourly", run: async () => {
    const faire = await fillFaireFees({ budgetMs: 5 * 60_000 }).catch((e) => ({ faireFees: `failed: ${(e as Error).message}` }));
    // Once: read which units of refunded, edited or cancelled orders carry a cost (then a quick no-op).
    const costQty = await refreshCostQuantities({ budgetMs: 10 * 60_000 }).catch((e) => ({ failed: (e as Error).message }));
    // Once: read the discount names of orders stored before they were kept (Orders page), newest first (then a quick no-op).
    const promos = await fillOrderPromos({ budgetMs: 10 * 60_000 }).catch((e) => ({ orderPromos: `failed: ${(e as Error).message}` }));
    // Bundle lines stored before their items were kept (or by a sync that missed them): read those orders again.
    const bundles = await fillBundleParts().catch((e) => ({ failed: (e as Error).message }));
    // What Shopify Payments kept per order, from its payout ledger (the only place Shop Pay Installments fees are).
    const payouts = await syncPayoutFees({ budgetMs: 5 * 60_000 }).catch((e) => ({ payoutFees: `failed: ${(e as Error).message}` }));
    return { ...faire, ...promos, ...payouts, costQuantities: costQty, bundles, orders: await applyCosts() };
  } },
  insights: { every: "nightly 05:00 ET", run: async (a: string[]) => (a[0] ? runInsights({ day: a[0], ai: a[1] !== "no-ai" }) : runNightlyInsights()) },
  attribution: { every: "nightly 04:00 ET", run: async (a: string[]) => runAttribution({ days: Number(a[0]) || 120 }) },
  // Ad platforms restate the last days (late conversions), so every run re-pulls 7 days.
  ads: { every: "hourly", run: async (a: string[]) => {
    const to = todayKey(); const from = a[0] || addDayKey(to, -6);
    const out: Record<string, unknown> = {};
    // Impact commissions: actions are approved or reversed for weeks after the sale, so re-read 60 days.
    const impactOn = await impactCreds().then((c) => Boolean(c.sid && c.token));
    // Once a day, re-pull 30 days: Meta still corrects a few impressions or cents on older days now and then,
    // and the hourly data check compares the last 30 days.
    // Google has its own marker, set only once its 30 days were really read, so a refused read is tried again next hour.
    const deepKey = "ads_deep_resync", googleDeepKey = "ads_deep_resync_google";
    const due = async (key: string) => !a[0] && (await prisma.setting.findUnique({ where: { key } }))?.value !== to;
    const deepDone = (key: string) => prisma.setting.upsert({ where: { key }, create: { key, value: to }, update: { value: to } });
    const deep = await due(deepKey), googleDeep = await due(googleDeepKey);
    for (const [name, fn] of [["meta", syncMeta], ["google", syncGoogle], ["tiktok", syncTikTok], ...(impactOn ? [["impact", syncImpact] as const] : [])] as const) {
      try {
        out[name] = await fn(name === "impact" && !a[0] ? addDayKey(to, -59) : (name === "google" ? googleDeep : deep) ? addDayKey(to, -29) : from, to);
        if (name === "google" && googleDeep) await deepDone(googleDeepKey);
        // First successful sync after connecting: load 13 months of history once.
        // A version suffix reloads a platform's history once when what we store changes
        // (Google v2: purchases only, on the day of purchase).
        const key = `ads_backfilled_${name}${HISTORY_VERSION[name] ? `_v${HISTORY_VERSION[name]}` : ""}`;
        if (!a[0] && !(await prisma.setting.findUnique({ where: { key } }))) {
          for (let start = addDayKey(to, -13 * 30); start < from; start = addDayKey(start, 30)) {
            const end = addDayKey(start, 29) < to ? addDayKey(start, 29) : to;
            await fn(start, end);
          }
          await prisma.setting.create({ data: { key, value: true } });
          out[`${name}_history`] = "13 months loaded";
        }
      } catch (e) { out[name] = (e as Error).message; }
    }
    if (deep) await deepDone(deepKey);
    // Spend by hour (for one-day charts) arrived after the daily history: load it once for the same 13 months.
    const hourKey = "ads_hourly_history_v1";
    if (!a[0] && !(await prisma.setting.findUnique({ where: { key: hourKey } }))) {
      out.hourly_history = await hourlyHistory(13);
      await prisma.setting.create({ data: { key: hourKey, value: true } });
    }
    return out;
  } },
  "ads-hourly": { every: "manual", run: async (a: string[]) => hourlyHistory(Number(a[0]) || 13) },
  "ads-backfill": { every: "manual", run: async (a: string[]) => {
    const months = Number(a[0]) || 13; const to = todayKey(); const out: Record<string, unknown> = {};
    for (let start = addDayKey(to, -months * 30); start <= to; start = addDayKey(start, 30)) {
      const end = addDayKey(start, 29) < to ? addDayKey(start, 29) : to;
      for (const [name, fn] of [["meta", syncMeta], ["google", syncGoogle], ["tiktok", syncTikTok]] as const) {
        try { await fn(start, end); } catch (e) { out[name] = (e as Error).message; }
      }
    }
    return out;
  } },
  "search-index": { every: "every 5 min inside the web service", run: async () => searchIndexPass({ budgetMs: 10 * 60_000 }) },
  "shopify-contacts": { every: "every 5 min inside the web service", run: async () => syncContacts({ budgetMs: 30 * 60_000 }) },
  // Also runs by itself about once an hour inside the web service while recordings arrive.
  "replay-prune": { every: "hourly (automatic)", run: async () => ({ ...(await pruneReplays()), botEvents: await pruneBotEvents(10 * 60_000) }) },
  // Score visits for bots again. "all" re-scores every visit since tracking began (after a rule change).
  "bot-score": { every: "every 5 min inside the web service; manual here", run: async (a: string[]) =>
    a[0] === "all" ? rescoreAll() : rescoreVisits() },
  klaviyo: { every: "every 3 hours", run: async (a: string[]) => syncKlaviyo(a[0] || addDayKey(todayKey(), -30), todayKey()) },
  // Compares what is stored with each source's own totals; the result is on the Data health page.
  verify: { every: "hourly", run: async () => { const r = await runChecks(); return { checks: r.checks.length, off: r.checks.filter((c) => !c.ok).length, errors: r.errors }; } },
  // Audiences for Meta and Google and purchases for Google. Sends nothing unless switched on (AD_SIGNALS); see the Ad signals page.
  "ad-signals": { every: "hourly inside the web service", run: async (a: string[]) => runAdSignals({ checkOnly: a[0] === "check" }) },
  // What Meta, Google and Klaviyo report back about what our tracking sent them (read-only).
  "tracking-lift": { every: "hourly inside the web service", run: async () => refreshLift() },
  "shopify-sessions": { every: "nightly", run: async () => {
    const rows = await shopifySessionsByDay(90);
    await prisma.setting.upsert({ where: { key: "shopify_sessions" }, create: { key: "shopify_sessions", value: rows }, update: { value: rows } });
    return { days: rows.length };
  } },
} as const;
