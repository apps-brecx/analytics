// The Google search behind each Google visit, worked out from the three sources read by
// integrations/google-searches.ts and kept in VisitSearch, so every page and list can show it.
// Best answer wins: Google Analytics' own search for the ad click, then the Google Ads search terms
// for the click's ad group and keyword, then (free Google visits) Search Console's searches for the page.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { pacificHour } from "../integrations/google-searches";
import { dayKey, startOfDayUtc, addDayKey } from "../tz";
import { matchAdClick, matchGa, matchGsc, merge, fromSpot, type AdClick, type AdTermRow, type Found, type Term } from "./search-match";

export type VisitSearchInfo = { kind: "ad" | "organic"; how: "analytics" | "ads" | "console"; exact: boolean; terms: Term[]; keyword: string | null; matchType: string | null; hidden: number };

const pacificDay = (d: Date) => format(new TZDate(d, "America/Los_Angeles"), "yyyy-MM-dd");
const GOOGLE_DEVICE: Record<string, string> = { mobile: "MOBILE", desktop: "DESKTOP", tablet: "TABLET" };

type S = { id: string; startedAt: Date; landingPage: string | null; device: string | null; country: string | null; channel: string; source: string | null; clickIdType: string | null; clickId: string | null; campaign: string | null };

export type OrderSearch = { orderId: string; paid: boolean; at: string; exact: boolean; terms: Term[]; keyword: string | null };
/** What the buyer searched on Google before each order: every Google visit of the last 90 days with a search, newest first. Orders without one are not in the map. */
export async function orderSearches(orderIds: string[]): Promise<Map<string, OrderSearch[]>> {
  const out = new Map<string, OrderSearch[]>();
  if (!orderIds.length) return out;
  // Every browser of the same shopper counts, like the visits on the order's own page.
  const rows = await prisma.$queryRaw<{ orderId: string; channel: string; startedAt: Date; exact: boolean; terms: Term[] | null; keyword: string | null }[]>`
    SELECT o.id "orderId", s.channel, s."startedAt", vs.exact, vs.terms, vs.keyword
      FROM "Order" o JOIN "Visitor" v0 ON v0.id = o."visitorId"
      CROSS JOIN LATERAL (SELECT v0.id UNION SELECT x.id FROM "Visitor" x WHERE x."personId" = v0."personId") v
      JOIN "WebSession" s ON s."visitorId" = v.id AND s."startedAt" >= o."processedAt" - interval '90 days' AND s."startedAt" <= o."processedAt" + interval '10 minutes'
      JOIN "VisitSearch" vs ON vs."sessionId" = s.id
     WHERE o.id IN (${Prisma.join(orderIds)}) ORDER BY s."startedAt" DESC`;
  for (const r of rows) {
    const terms = merge(r.terms ?? []);
    if (!terms.length && !r.keyword) continue;
    const a = out.get(r.orderId) ?? [];
    a.push({ orderId: r.orderId, paid: r.channel === "google_paid", at: r.startedAt.toISOString(), exact: r.exact, terms, keyword: r.keyword });
    out.set(r.orderId, a);
  }
  return out;
}

/** Work out (again) the search for every Google visit that started on these store days. */
export async function computeVisitSearches(from: string, to: string) {
  const gte = startOfDayUtc(from), lt = startOfDayUtc(addDayKey(to, 1));
  const sessions = await prisma.$queryRaw<S[]>`
    SELECT id, "startedAt", "landingPage", device, country, channel, source, "clickIdType", "clickId", campaign FROM "WebSession"
     WHERE "startedAt" >= ${gte} AND "startedAt" < ${lt} AND NOT "isBot"
       AND (channel = 'google_paid' OR (channel = 'organic_search' AND source ILIKE '%google%'))`;
  if (!sessions.length) return { visits: 0, found: 0 };
  const ads = sessions.filter((s) => s.channel === "google_paid"), free = sessions.filter((s) => s.channel !== "google_paid");
  const out = new Map<string, VisitSearchInfo>();

  // Google Ads: the click by gclid, its day's clicks and search terms
  const gclids = ads.filter((s) => s.clickIdType === "gclid" && s.clickId).map((s) => s.clickId!);
  const myClicks = gclids.length ? await prisma.googleAdClick.findMany({ where: { gclid: { in: gclids } } }) : [];
  const byGclid = new Map(myClicks.map((c) => [c.gclid, c]));
  const days = [...new Set([...myClicks.map((c) => c.date), ...ads.map((s) => dayKey(s.startedAt))])];
  const [dayClicks, termRows] = days.length ? await Promise.all([
    prisma.googleAdClick.findMany({ where: { date: { in: days } }, select: { date: true, campaignId: true, adGroupId: true, keyword: true, device: true } }),
    prisma.googleSearchTerm.findMany({ where: { date: { in: days } }, select: { date: true, level: true, campaignId: true, adGroupId: true, keyword: true, device: true, term: true, clicks: true } }),
  ]) : [[], []];
  const adFound = new Map<string, Found & { keyword: string | null; matchType: string | null }>();
  for (const s of ads) {
    const c = s.clickId ? byGclid.get(s.clickId) : undefined;
    if (c) {
      const f = matchAdClick(c as AdClick, termRows as AdTermRow[], dayClicks as AdClick[]);
      if (f || c.keyword) adFound.set(s.id, { ...(f ?? { exact: false, terms: [], hidden: 0 }), keyword: c.keyword, matchType: c.matchType });
    } else if (s.campaign && /^\d+$/.test(s.campaign)) {
      // iPhone clicks (gbraid/wbraid) and clicks Google hasn't listed yet: the campaign's searches that day on that device
      const day = dayKey(s.startedAt), dev = GOOGLE_DEVICE[s.device ?? ""] ?? "";
      const rows = termRows.filter((r) => r.date === day && r.campaignId === s.campaign && r.level !== "keyword");
      const onDev = rows.some((r) => r.device) && dev ? rows.filter((r) => r.device === dev) : rows;
      const f = fromSpot(onDev.map((r) => ({ q: r.term, clicks: r.clicks })), null);
      if (f) adFound.set(s.id, { ...f, keyword: null, matchType: null });
    }
  }

  // Google Analytics: same minute, landing page, device and country
  const ga = ads.length ? await prisma.gaAdQuery.findMany({ where: { at: { gte: new Date(gte.getTime() - 10 * 60_000), lt: new Date(lt.getTime() + 10 * 60_000) } } }) : [];
  const gaFound = matchGa(ads.map((s) => ({ id: s.id, at: s.startedAt.getTime(), page: s.landingPage ?? "/", device: s.device ?? "", country: s.country ?? "" })),
    ga.map((r) => ({ at: r.at.getTime(), page: r.page, device: r.device, country: r.country, query: r.query, sessions: r.sessions })));

  for (const s of ads) {
    const g = gaFound.get(s.id), a = adFound.get(s.id);
    const base = { kind: "ad" as const, keyword: a?.keyword ?? null, matchType: a?.matchType ?? null };
    // Analytics wins when it is exact, or when the ads report has nothing better
    if (g && g.terms.length && (g.exact || !a?.exact)) out.set(s.id, { ...base, how: "analytics", exact: g.exact, terms: g.terms, hidden: 0 });
    else if (a) out.set(s.id, { ...base, how: "ads", exact: a.exact, terms: a.terms, hidden: a.hidden });
  }

  // Search Console for free Google visits (its days are Pacific time)
  // By the hour first (fresher and narrower), else the day.
  const pdays = [...new Set(free.flatMap((s) => [pacificDay(s.startedAt), pacificHour(s.startedAt)]))];
  const gsc = pdays.length ? await prisma.gscSearch.findMany({ where: { date: { in: pdays } }, select: { date: true, page: true, device: true, query: true, clicks: true } }) : [];
  for (const s of free) {
    const v = { page: s.landingPage ?? "/", device: GOOGLE_DEVICE[s.device ?? ""] ?? "" };
    const f = matchGsc({ ...v, date: pacificHour(s.startedAt) }, gsc) ?? matchGsc({ ...v, date: pacificDay(s.startedAt) }, gsc);
    if (f) out.set(s.id, { kind: "organic", how: "console", exact: f.exact, terms: f.terms, keyword: null, matchType: null, hidden: f.hidden });
  }

  const ids = sessions.map((s) => s.id);
  const data = [...out].map(([sessionId, v]) => ({ sessionId, kind: v.kind, how: v.how, exact: v.exact, terms: v.terms, keyword: v.keyword, matchType: v.matchType, hidden: v.hidden }));
  for (let i = 0; i < ids.length; i += 1000) {
    const part = new Set(ids.slice(i, i + 1000));
    await prisma.$transaction([
      prisma.visitSearch.deleteMany({ where: { sessionId: { in: [...part] } } }),
      prisma.visitSearch.createMany({ data: data.filter((d) => part.has(d.sessionId)) }),
    ]);
  }
  return { visits: sessions.length, found: out.size, exact: [...out.values()].filter((v) => v.exact).length, analytics: [...out.values()].filter((v) => v.how === "analytics").length };
}

/** The saved search for each visit id that has one. */
export async function visitSearches(ids: string[]): Promise<Map<string, VisitSearchInfo>> {
  if (!ids.length) return new Map();
  const rows = await prisma.visitSearch.findMany({ where: { sessionId: { in: ids } } }).catch(() => []);
  return new Map(rows.map((r) => [r.sessionId, { kind: r.kind as VisitSearchInfo["kind"], how: r.how as VisitSearchInfo["how"], exact: r.exact, terms: merge((r.terms as Term[]) ?? []), keyword: r.keyword, matchType: r.matchType, hidden: r.hidden }]));
}
