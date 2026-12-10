// Every scheduled job, its cadence and how to run it. scripts/run.ts runs one
// by name; the Render cron services call `npm run job -- <name>`.
import { runAttribution } from "./attribution";
import { runInsights } from "./insights";
import { applyCosts } from "../costs";
import { rebuildCustomers, shopifyGql, shopifySessionsByDay, syncOrders, syncProducts } from "../integrations/shopify";
import { syncMeta } from "../integrations/meta";
import { syncGoogle } from "../integrations/google";
import { syncTikTok } from "../integrations/tiktok";
import { syncKlaviyo } from "../integrations/klaviyo";
import { prisma } from "../db";
import { backfillUnitCosts, syncShippingCosts, syncUnitCosts } from "../integrations/inventoryHub";
import { addDayKey, todayKey } from "../tz";
import { pruneReplays } from "../site/replay";

export const JOBS = {
  "shopify-orders": { every: "every 15 min", run: async (a: string[]) => { const n = await syncOrders({ since: a[0] }); await rebuildCustomers(); await applyCosts({ syncedAt: { gte: new Date(Date.now() - 3_600_000) } });
    const sc = await shopifyGql<{ currentAppInstallation: { accessScopes: { handle: string }[] } }>("{ currentAppInstallation { accessScopes { handle } } }").then((d) => d.currentAppInstallation.accessScopes.map((x) => x.handle).join(",")).catch((e) => `scopes? ${(e as Error).message}`);
    // Once Shopify grants full order history, load everything older than the 60-day window, once.
    let history: number | undefined;
    if (sc.includes("read_all_orders") && !(await prisma.setting.findUnique({ where: { key: "orders_history_loaded" } }))) {
      history = await syncOrders({ since: "2019-01-01T00:00:00Z" });
      await rebuildCustomers(); await applyCosts();
      await prisma.setting.create({ data: { key: "orders_history_loaded", value: true } });
    }
    return { orders: n, scopes: sc, ...(history !== undefined ? { history } : {}) }; } },
  "shopify-products": { every: "hourly", run: async () => ({ products: await syncProducts() }) },
  "costs-hub": { every: "hourly", run: async () => {
    const c = await syncUnitCosts();
    // First successful run after Inventory Hub connects: load 24 months of cost and label-cost history, once.
    if (!(await prisma.setting.findUnique({ where: { key: "costs_history_loaded" } }))) {
      await backfillUnitCosts(24);
      const hist = await syncShippingCosts(addDayKey(todayKey(), -730), todayKey());
      const applied = await applyCosts();
      await prisma.setting.create({ data: { key: "costs_history_loaded", value: true } });
      return { ...c, history: { shippingMatched: hist, ordersCosted: applied } };
    }
    const s = await syncShippingCosts(addDayKey(todayKey(), -30), todayKey());
    return { ...c, shippingMatched: s };
  } },
  "costs-backfill": { every: "manual", run: async (a: string[]) => { await backfillUnitCosts(Number(a[0]) || 24); return { ok: true }; } },
  "costs-apply": { every: "nightly", run: async () => ({ orders: await applyCosts() }) },
  insights: { every: "nightly 05:00 ET", run: async (a: string[]) => runInsights({ day: a[0] || undefined, ai: a[1] !== "no-ai" }) },
  attribution: { every: "nightly 04:00 ET", run: async (a: string[]) => runAttribution({ days: Number(a[0]) || 120 }) },
  // Ad platforms restate the last days (late conversions), so every run re-pulls 7 days.
  ads: { every: "hourly", run: async (a: string[]) => {
    const to = todayKey(); const from = a[0] || addDayKey(to, -6);
    const out: Record<string, unknown> = {};
    for (const [name, fn] of [["meta", syncMeta], ["google", syncGoogle], ["tiktok", syncTikTok]] as const) {
      try {
        out[name] = await fn(from, to);
        // First successful sync after connecting: load 13 months of history once.
        const key = `ads_backfilled_${name}`;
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
    return out;
  } },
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
  // Also runs by itself about once an hour inside the web service while recordings arrive.
  "replay-prune": { every: "hourly (automatic)", run: async () => pruneReplays() },
  klaviyo: { every: "every 3 hours", run: async (a: string[]) => syncKlaviyo(a[0] || addDayKey(todayKey(), -30), todayKey()) },
  "shopify-sessions": { every: "nightly", run: async () => {
    const rows = await shopifySessionsByDay(90);
    await prisma.setting.upsert({ where: { key: "shopify_sessions" }, create: { key: "shopify_sessions", value: rows }, update: { value: rows } });
    return { days: rows.length };
  } },
} as const;
