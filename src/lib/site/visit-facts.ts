// Everything we know about one visit and the person behind it, for the "About this visit" panel on a
// recording: where they came from, who they are (customer or not, earlier visits and orders), what
// happened on the visit (products, searches, codes, checkout), and their device and place.
import { prisma } from "../db";
import { channelLabel } from "../channels";
import { n } from "./common";
import { visitSearches } from "./visit-search";

type Ev = { ts: Date; type: string; path: string | null; props: unknown };
type S = {
  id: string; visitorId: string; startedAt: Date | string; endedAt: Date | string; referrer: string | null; landingPage: string | null; exitPath: string | null;
  channel: string; source: string | null; medium: string | null; campaign: string | null; content: string | null; term: string | null;
  clickIdType: string | null; adId: string | null; marketing: boolean | null; region: string | null;
};
const CLICK: Record<string, string> = { fbclid: "Meta ad click", gclid: "Google ad click", gbraid: "Google ad click (iPhone)", wbraid: "Google ad click (iPhone)", ttclid: "TikTok ad click", msclkid: "Microsoft ad click", epik: "Pinterest ad click", ScCid: "Snapchat ad click", sccid: "Snapchat ad click" };
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** "m.facebook.com" from a full address; null for none or our own store. */
export function refHost(ref: string | null): string | null {
  if (!ref) return null;
  try { const h = new URL(ref).hostname.replace(/^www\./, ""); return /(^|\.)syruvia\.com$|myshopify\.com$/.test(h) ? null : h; } catch { return null; }
}

export async function visitFacts(s: S, events: Ev[], customerId: string | null) {
  const start = new Date(s.startedAt);
  const handles = [...new Set(events.filter((e) => e.type === "page_view" && e.path).map((e) => /\/products\/([^/?]+)/.exec(e.path!)?.[1]).filter((h): h is string => !!h))];
  const adKey = s.adId ? s.adId : null;
  const [visits, earlier, lastBefore, firstSeen, products, ad, ordersBefore, customer, googleSearch] = await Promise.all([
    prisma.webSession.count({ where: { visitorId: s.visitorId, isBot: false } }),
    prisma.webSession.count({ where: { visitorId: s.visitorId, startedAt: { lt: start } } }),
    prisma.webSession.findFirst({ where: { visitorId: s.visitorId, startedAt: { lt: start } }, orderBy: { startedAt: "desc" }, select: { startedAt: true, channel: true } }),
    prisma.visitor.findUnique({ where: { id: s.visitorId }, select: { firstSeen: true, firstChannel: true } }),
    handles.length ? prisma.product.findMany({ where: { handle: { in: handles } }, select: { handle: true, title: true } }) : [],
    adKey ? prisma.adEntity.findFirst({ where: { externalId: adKey, level: "ad" }, select: { name: true, campaignId: true, platform: true } }) : null,
    customerId ? prisma.order.findMany({ where: { customerId, processedAt: { lt: start }, test: false }, select: { totalSales: true, processedAt: true }, orderBy: { processedAt: "desc" } }) : [],
    customerId ? prisma.customer.findUnique({ where: { id: customerId }, select: { ordersCount: true, totalSpent: true, firstOrderAt: true, lastOrderAt: true, tags: true, firstChannel: true } }).catch(() => null) : null,
    visitSearches([s.id]),
  ]);
  // A Google visit (ad, or free search on Google) gets a "Google search" row even before the search is known.
  const google = s.channel === "google_paid" ? "ad" as const : s.channel === "organic_search" && /google/i.test(s.source ?? "") ? "organic" as const : null;
  const campaignName = ad?.campaignId ? (await prisma.adEntity.findFirst({ where: { externalId: ad.campaignId, level: "campaign" }, select: { name: true } }))?.name ?? null : null;
  const titles = new Map(products.map((p) => [p.handle ?? "", p.title]));

  // what happened
  const count = (t: string) => events.filter((e) => e.type === t).length;
  const searches = [...new Set(events.filter((e) => e.type === "search_submitted").map((e) => str((e.props as Record<string, unknown>)?.q)).filter(Boolean))];
  const codes = [...new Set(events.flatMap((e) => {
    const p = (e.props ?? {}) as Record<string, unknown>;
    if (e.type === "discount_tried") return [str(p.code)];
    if (Array.isArray(p.codes)) return p.codes.map(String);
    return [];
  }).filter(Boolean))];
  const ckEv = [...events].reverse().find((e) => e.type.startsWith("checkout_") || e.type === "payment_info_submitted");
  const ckp = (ckEv?.props ?? {}) as Record<string, unknown>;
  const collections = [...new Set(events.filter((e) => e.type === "collection_viewed").map((e) => str((e.props as Record<string, unknown>)?.handle)).filter(Boolean))];

  return {
    from: {
      channel: channelLabel(s.channel),
      referrer: s.referrer, referrerHost: refHost(s.referrer),
      landing: s.landingPage, exit: s.exitPath,
      utm: [["Source", s.source], ["Medium", s.medium], ["Campaign", s.campaign], ["Content", s.content], ["Term", s.term]].filter(([, v]) => v) as [string, string][],
      click: s.clickIdType ? CLICK[s.clickIdType] ?? `${s.clickIdType} click` : null,
      ad: ad ? { name: ad.name, campaign: campaignName } : s.adId ? { name: `Ad ${s.adId}`, campaign: null } : null,
      google, search: googleSearch.get(s.id) ?? null,
    },
    person: {
      visits, visitNumber: earlier + 1,
      firstSeen: firstSeen?.firstSeen ?? null, firstChannel: firstSeen?.firstChannel ? channelLabel(firstSeen.firstChannel) : null,
      lastVisit: lastBefore ? { at: lastBefore.startedAt, channel: channelLabel(lastBefore.channel) } : null,
      ordersBefore: ordersBefore.length, spentBefore: ordersBefore.reduce((a, o) => a + n(o.totalSales), 0), lastOrderBefore: ordersBefore[0]?.processedAt ?? null,
      customer: customer ? { orders: customer.ordersCount, spent: n(customer.totalSpent), since: customer.firstOrderAt, last: customer.lastOrderAt, tags: customer.tags ?? [], firstChannel: customer.firstChannel ? channelLabel(customer.firstChannel) : null } : null,
      marketing: s.marketing,
    },
    visit: {
      start, end: new Date(s.endedAt),
      products: handles.map((h) => ({ handle: h, title: titles.get(h) ?? h.replace(/-/g, " ") })),
      collections, searches, codes,
      adds: count("add_to_cart"), removes: count("remove_from_cart"),
      checkout: ckEv ? { value: typeof ckp.value === "number" ? ckp.value : null, items: typeof ckp.items === "number" ? ckp.items : null } : null,
    },
  };
}
export type VisitFacts = Awaited<ReturnType<typeof visitFacts>>;
