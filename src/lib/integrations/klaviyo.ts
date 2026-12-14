// Klaviyo Reporting API: campaign and flow performance (email + SMS) per day.
// Auth: the private key saved on the Connections page (or KLAVIYO_API_KEY); read-only scopes: campaigns, flows, metrics, reports.
// The reporting endpoints are heavily rate limited (a few calls per minute, ~225/day),
// so one run makes one campaign call and one flow call.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { markSync, num } from "./ads-common";
import { klaviyoAuth } from "../connect/creds";
import { addDayKey, eachDay, startOfDayUtc, dayKey } from "../tz";

const BASE = "https://a.klaviyo.com/api";
const REV = process.env.KLAVIYO_REVISION || "2025-10-15";

export async function k<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const auth = await klaviyoAuth();
  for (let a = 0; a < 5; a++) {
    const r = await fetch(path.startsWith("http") ? path : BASE + path, {
      method: init?.method || "GET",
      headers: { Authorization: auth, revision: REV, accept: "application/vnd.api+json", "content-type": "application/vnd.api+json" },
      body: init?.body ? JSON.stringify(init.body) : undefined,
    });
    if (r.status === 429) { await new Promise((s) => setTimeout(s, 1000 * Number(r.headers.get("retry-after") || 30))); continue; }
    if (!r.ok) throw new Error(`Klaviyo ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const text = await r.text(); // event writes answer 202 with no body
    return (text ? JSON.parse(text) : {}) as T;
  }
  throw new Error("Klaviyo: rate limited");
}

async function placedOrderMetricId(): Promise<string> {
  const s = await prisma.setting.findUnique({ where: { key: "klaviyo_placed_order_metric" } });
  if (s) return s.value as string;
  // The metrics list can only be filtered by integration, so read it all and match the name here.
  type M = { id: string; attributes: { name: string; integration?: { key?: string; name?: string } } };
  const all: M[] = [];
  let next: string | null = "/metrics/";
  for (let p = 0; next && p < 20; p++) {
    const j: { data: M[]; links?: { next?: string | null } } = await k(next);
    all.push(...j.data);
    next = j.links?.next || null;
  }
  const placed = all.filter((x) => x.attributes.name === "Placed Order");
  const isShopify = (x: M) => x.attributes.integration?.key === "shopify" || x.attributes.integration?.name === "Shopify";
  const m = placed.find(isShopify) ?? placed[0];
  if (!m) throw new Error("Klaviyo: no Placed Order metric");
  await prisma.setting.upsert({ where: { key: "klaviyo_placed_order_metric" }, create: { key: "klaviyo_placed_order_metric", value: m.id }, update: { value: m.id } });
  return m.id;
}

const STATS = ["recipients", "opens_unique", "clicks_unique", "unsubscribes", "conversions", "conversion_value"];
type Result = { groupings: Record<string, string>; statistics: Record<string, number | number[]> };

const nameCache = new Map<string, { name: string; sendDay?: string }>();
async function nameOf(kind: "campaign" | "flow", id: string) {
  if (nameCache.has(kind + id)) return nameCache.get(kind + id)!;
  try {
    const j = await k<{ data: { attributes: { name: string; send_time?: string; scheduled_at?: string } } }>(`/${kind}s/${id}/`);
    const t = j.data.attributes.send_time || j.data.attributes.scheduled_at;
    const v = { name: j.data.attributes.name, sendDay: t ? dayKey(new Date(t)) : undefined };
    nameCache.set(kind + id, v);
    return v;
  } catch { return { name: `${kind} ${id}` }; }
}

/** Klaviyo's own campaign totals over a window (one call), for checking stored campaign stats. */
export async function klaviyoCampaignTotals(from: string, to: string) {
  const metric = await placedOrderMetricId();
  const timeframe = { start: startOfDayUtc(from).toISOString(), end: startOfDayUtc(addDayKey(to, 1)).toISOString() };
  const camp = await k<{ data: { attributes: { results: Result[] } } }>("/campaign-values-reports/", {
    method: "POST",
    body: { data: { type: "campaign-values-report", attributes: { statistics: STATS, timeframe, conversion_metric_id: metric } } },
  });
  const out = new Map<string, number[]>();
  for (const r of camp.data.attributes.results) {
    const s = r.statistics as Record<string, number>, id = r.groupings.campaign_id;
    const cur = out.get(id) ?? [0, 0, 0, 0, 0];
    [s.recipients, s.opens_unique, s.clicks_unique, s.conversions, s.conversion_value].forEach((v, i) => { cur[i] += num(v); });
    out.set(id, cur);
  }
  return [...out].map(([id, v]) => ({ id, recipients: v[0], opens: v[1], clicks: v[2], orders: v[3], value: v[4] }));
}

/** A light call that proves the Klaviyo sign-in works; returns the account's name. */
export async function klaviyoAccountName(): Promise<string> {
  const j = await k<{ data: { attributes: { contact_information?: { organization_name?: string } } }[] }>("/accounts/");
  return j.data[0]?.attributes.contact_information?.organization_name ?? "connected";
}

export async function syncKlaviyo(from: string, to: string) {
  try {
    const metric = await placedOrderMetricId();
    const timeframe = { start: startOfDayUtc(from).toISOString(), end: startOfDayUtc(addDayKey(to, 1)).toISOString() };
    let rows = 0;

    // Campaigns: one values report; a campaign's numbers land on its send day.
    const camp = await k<{ data: { attributes: { results: Result[] } } }>("/campaign-values-reports/", {
      method: "POST",
      body: { data: { type: "campaign-values-report", attributes: { statistics: STATS, timeframe, conversion_metric_id: metric } } },
    });
    const campRows: Prisma.EmailStatDailyCreateManyInput[] = [];
    for (const r of camp.data.attributes.results) {
      const id = r.groupings.campaign_id;
      const n = await nameOf("campaign", id);
      const s = r.statistics as Record<string, number>;
      campRows.push({ source: "klaviyo", kind: "campaign", externalId: id, name: n.name, channel: r.groupings.send_channel === "sms" ? "sms" : "email", date: new Date(n.sendDay || from), recipients: num(s.recipients), opens: num(s.opens_unique), clicks: num(s.clicks_unique), unsubscribes: num(s.unsubscribes), platOrders: num(s.conversions), platRevenue: num(s.conversion_value) });
    }

    // Flows: daily series report.
    const flow = await k<{ data: { attributes: { results: Result[]; date_times: string[] } } }>("/flow-series-reports/", {
      method: "POST",
      body: { data: { type: "flow-series-report", attributes: { statistics: STATS, timeframe, interval: "daily", conversion_metric_id: metric } } },
    });
    const days = flow.data.attributes.date_times.map((t) => dayKey(new Date(t)));
    const flowAgg = new Map<string, { externalId: string; channel: string; date: string; v: number[] }>();
    for (const r of flow.data.attributes.results) {
      const id = r.groupings.flow_id;
      const channel = r.groupings.send_channel === "sms" ? "sms" : "email";
      days.forEach((d, i) => {
        const key = `${id}|${channel}|${d}`;
        const cur = flowAgg.get(key) ?? { externalId: id, channel, date: d, v: [0, 0, 0, 0, 0, 0] };
        STATS.forEach((st, j) => { cur.v[j] += num((r.statistics[st] as number[])[i]); });
        flowAgg.set(key, cur);
      });
    }
    const flowRows: Prisma.EmailStatDailyCreateManyInput[] = [];
    for (const f of flowAgg.values()) {
      if (f.v.every((x) => x === 0)) continue;
      const n = await nameOf("flow", f.externalId);
      flowRows.push({ source: "klaviyo", kind: "flow", externalId: f.externalId, name: n.name, channel: f.channel, date: new Date(f.date), recipients: f.v[0], opens: f.v[1], clicks: f.v[2], unsubscribes: f.v[3], platOrders: f.v[4], platRevenue: f.v[5] });
    }

    // Campaigns sent before `from` can still earn revenue in the window: their
    // row is keyed on the send day, so replace by campaign id, flows by date range.
    await prisma.$transaction(async (tx) => {
      await tx.emailStatDaily.deleteMany({ where: { source: "klaviyo", kind: "campaign", externalId: { in: campRows.map((r) => r.externalId as string) } } });
      await tx.emailStatDaily.deleteMany({ where: { source: "klaviyo", kind: "flow", date: { gte: new Date(from), lte: new Date(to) } } });
      if (campRows.length) await tx.emailStatDaily.createMany({ data: campRows, skipDuplicates: true });
      if (flowRows.length) await tx.emailStatDaily.createMany({ data: flowRows, skipDuplicates: true });
    }, { timeout: 120_000 });
    rows = campRows.length + flowRows.length;
    await markSync("klaviyo", true, rows);
    return { campaigns: campRows.length, flowDays: flowRows.length, days: eachDay(from, to).length };
  } catch (e) {
    await markSync("klaviyo", false, 0, (e as Error).message);
    throw e;
  }
}
