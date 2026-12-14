// impact.com (affiliate network), read with the brand account's API credentials: every "action"
// (a conversion a partner was credited with), its partner, the commission (payout) and the order.
// Auth: HTTP Basic, Account SID + Auth Token (Impact: Settings, API). Read-only use only.
// Docs: https://integrations.impact.com/brand-api-reference (Actions: max 45 days per request,
// at most 3 years back, page size 2,000 to 20,000).
//
// What it gives the dashboard:
//  - AffiliateAction rows (one per action), linked to our order when Impact's order id matches.
//  - Daily commission totals as AdStatDaily rows with platform "impact", so commissions count as
//    marketing spend on every page that sums spend (Summary, channel pages, Ask AI).
//  - Partner names for the Affiliates page (Impact's links carry only the partner number).
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { impactCreds } from "../connect/creds";
import { addDayKey, dayKey, startOfDayUtc } from "../tz";

const BASE = process.env.IMPACT_API_BASE || "https://api.impact.com";
export const PLATFORM = "impact";
const MAX_DAYS = 45;

type Json = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const num = (v: unknown): number => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[$,\s]/g, "")); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const date = (v: unknown): Date | null => { const s = str(v); if (!s) return null; const d = new Date(s); return isNaN(d.getTime()) ? null : d; };

export type ImpactCreds = { sid: string; token: string };

async function get(path: string, c: ImpactCreds): Promise<Json> {
  const url = path.startsWith("http") ? path : `${BASE}${path}`;
  const auth = `Basic ${Buffer.from(`${c.sid}:${c.token}`).toString("base64")}`;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: { Authorization: auth, Accept: "application/json" } });
    if (r.status === 429 && attempt < 4) { await new Promise((ok) => setTimeout(ok, 2000 * (attempt + 1))); continue; }
    const text = await r.text();
    if (r.status === 401 || r.status === 403) throw new Error("Impact refused the Account SID / Auth Token. Check them in Impact: Settings, API.");
    if (!r.ok) throw new Error(`Impact said ${r.status}: ${text.slice(0, 200)}`);
    return JSON.parse(text) as Json;
  }
}

/** Every page of a list call (Impact gives "@nextpageuri" while there are more). */
async function all(path: string, key: string, c: ImpactCreds): Promise<Json[]> {
  const out: Json[] = [];
  let next: string | null = path;
  for (let page = 0; next && page < 200; page++) {
    const j = await get(next, c);
    out.push(...((j[key] as Json[]) ?? []));
    const n = str(j["@nextpageuri"]);
    next = n ? (n.startsWith("http") ? n : `${BASE}${n}`) : null;
  }
  return out;
}

export async function impactCampaigns(c: ImpactCreds): Promise<{ id: string; name: string }[]> {
  const rows = await all(`/Advertisers/${encodeURIComponent(c.sid)}/Campaigns?PageSize=100`, "Campaigns", c);
  return rows.map((r) => ({ id: str(r.Id) ?? "", name: str(r.Name) ?? "" })).filter((r) => r.id);
}

/** The Connections page check: the credentials work and the account has a program. */
export async function impactCheck(c: ImpactCreds): Promise<{ who: string | null }> {
  const camps = await impactCampaigns(c);
  if (!camps.length) throw new Error("Signed in, but Impact shows no programs for this account");
  return { who: camps.map((x) => x.name).join(", ").slice(0, 120) || null };
}

// ---------- reading actions (pure, tested) ----------

export type ActionRow = {
  id: string; source: string; orderRef: string | null; partnerId: string | null; partnerName: string | null; campaignId: string | null;
  state: string; amount: number; payout: number; currency: string; eventDate: Date; lockingDate: Date | null;
};

export function mapAction(a: Json): ActionRow | null {
  const id = str(a.Id), eventDate = date(a.EventDate) ?? date(a.CreationDate);
  if (!id || !eventDate) return null;
  return {
    id: `impact:${id}`, source: PLATFORM, orderRef: str(a.Oid), partnerId: str(a.MediaPartnerId), partnerName: str(a.MediaPartnerName),
    campaignId: str(a.CampaignId), state: (str(a.State) ?? "PENDING").toUpperCase(),
    amount: num(a.Amount), payout: num(a.Payout), currency: (str(a.Currency) ?? "USD").toUpperCase(), eventDate, lockingDate: date(a.LockingDate),
  };
}

/** Ways Impact's order id can name one of our orders: the Shopify id, or the order name with or without "#". */
export function orderRefKeys(ref: string): string[] {
  const r = ref.trim();
  return [...new Set([r, r.replace(/^#/, ""), r.startsWith("#") ? r : `#${r}`])];
}

/** Daily commission totals per program and partner; a reversed action is no cost. */
export function dailyTotals(rows: ActionRow[], sid: string) {
  const m = new Map<string, { date: string; campaignId: string; adsetId: string; spend: number; purchases: number; value: number }>();
  for (const r of rows) {
    if (r.state === "REVERSED") continue;
    const day = dayKey(r.eventDate), camp = r.campaignId ?? "0", partner = r.partnerId ?? "0";
    const k = `${day}|${camp}|${partner}`;
    const x = m.get(k) ?? { date: day, campaignId: camp, adsetId: partner, spend: 0, purchases: 0, value: 0 };
    x.spend += r.payout; x.purchases += 1; x.value += r.amount;
    m.set(k, x);
  }
  return [...m.values()].map((x) => ({ platform: PLATFORM, accountId: sid, date: x.date, campaignId: x.campaignId, adsetId: x.adsetId,
    spend: Math.round(x.spend * 100) / 100, platPurchases: x.purchases, platValue: Math.round(x.value * 100) / 100 }));
}

// ---------- syncing ----------

/** Read Impact's actions with an event date from `from` to `to` (store days), store them and rebuild those days' totals. */
export async function syncImpact(from: string, to: string): Promise<{ actions: number; matched: number; payout: number }> {
  const c = await impactCreds();
  if (!c.sid || !c.token) throw new Error("Impact is not connected: add the Account SID and Auth Token on the Connections page");
  const camps = await impactCampaigns(c);
  const rows: ActionRow[] = [];
  for (const camp of camps) {
    for (let a = from; a <= to; a = addDayKey(a, MAX_DAYS)) {
      const b = addDayKey(a, MAX_DAYS - 1) < to ? addDayKey(a, MAX_DAYS - 1) : to;
      const q = new URLSearchParams({ CampaignId: camp.id, ActionDateStart: startOfDayUtc(a).toISOString().replace(/\.\d{3}Z$/, "Z"), ActionDateEnd: startOfDayUtc(addDayKey(b, 1)).toISOString().replace(/\.\d{3}Z$/, "Z"), PageSize: "2000" });
      for (const x of await all(`/Advertisers/${encodeURIComponent(c.sid)}/Actions?${q}`, "Actions", c)) { const m = mapAction(x); if (m) rows.push(m); }
    }
  }
  // Link each action to our order.
  const refs = [...new Set(rows.map((r) => r.orderRef).filter((x): x is string => !!x))];
  const byRef = new Map<string, string>();
  for (let i = 0; i < refs.length; i += 1000) {
    const keys = refs.slice(i, i + 1000).flatMap(orderRefKeys);
    const found = await prisma.order.findMany({ where: { OR: [{ id: { in: keys } }, { name: { in: keys } }] }, select: { id: true, name: true } });
    for (const o of found) { byRef.set(o.id, o.id); byRef.set(o.name, o.id); }
  }
  const orderOf = (ref: string | null) => (ref ? orderRefKeys(ref).map((k) => byRef.get(k)).find(Boolean) ?? null : null);
  let matched = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const part = rows.slice(i, i + 200);
    await prisma.$transaction(part.map((r) => {
      const orderId = orderOf(r.orderRef);
      if (orderId) matched++;
      const data = { ...r, orderId };
      return prisma.affiliateAction.upsert({ where: { id: r.id }, create: data, update: data });
    }));
  }
  // The days just read are rebuilt from the stored actions (so a day split across two reads stays whole).
  const lo = startOfDayUtc(from), hi = startOfDayUtc(addDayKey(to, 1));
  const stored = (await prisma.affiliateAction.findMany({ where: { source: PLATFORM, eventDate: { gte: lo, lt: hi } } }))
    .map((r) => ({ ...r, amount: Number(r.amount), payout: Number(r.payout) }));
  const totals = dailyTotals(stored, c.sid);
  await prisma.$transaction([
    prisma.adStatDaily.deleteMany({ where: { platform: PLATFORM, date: { gte: new Date(from), lte: new Date(to) } } }),
    prisma.adStatDaily.createMany({ data: totals.map((t) => ({ ...t, date: new Date(t.date) })) }),
  ]);
  return { actions: rows.length, matched, payout: Math.round(totals.reduce((s, t) => s + t.spend, 0) * 100) / 100 };
}

/** Partner names Impact knows, by "impact:<partner id>" (the key the Affiliates page uses). */
export async function impactPartnerNames(): Promise<Record<string, string>> {
  const rows = await prisma.$queryRaw<{ partnerId: string; partnerName: string }[]>(Prisma.sql`
    SELECT DISTINCT ON ("partnerId") "partnerId", "partnerName" FROM "AffiliateAction"
     WHERE "partnerId" IS NOT NULL AND "partnerName" IS NOT NULL ORDER BY "partnerId", "eventDate" DESC`);
  return Object.fromEntries(rows.map((r) => [`impact:${r.partnerId}`, r.partnerName]));
}

/** For the Affiliates page: the partner Impact credited for each of these orders (latest non-reversed action). */
export async function impactPartnerByOrder(orderIds: string[]): Promise<Map<string, { partnerId: string; partnerName: string | null; payout: number }>> {
  const out = new Map<string, { partnerId: string; partnerName: string | null; payout: number }>();
  for (let i = 0; i < orderIds.length; i += 1000) {
    const rows = await prisma.affiliateAction.findMany({ where: { orderId: { in: orderIds.slice(i, i + 1000) }, state: { not: "REVERSED" }, partnerId: { not: null } }, orderBy: { eventDate: "asc" } });
    for (const r of rows) {
      const had = out.get(r.orderId!);
      out.set(r.orderId!, { partnerId: r.partnerId!, partnerName: r.partnerName, payout: (had?.payout ?? 0) + Number(r.payout) });
    }
  }
  return out;
}
