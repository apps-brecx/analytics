// Recognizing a returning shopper whose browser lost our ID (cookies and site data cleared), without
// anything they typed: same internet connection, same device, and the old ID never seen again.
//
// How a match is made. When a person opens the site on a browser we have never seen, we look for
// earlier browsers on the same connection with the same device (model, screen, processor, language,
// time zone, browser). It is a match only when all of these hold:
// - exactly one earlier shopper fits; two who fit equally are left alone,
// - the earlier browser went quiet before this one appeared, and its browser version is not newer,
// - the connection is not a crowd (an office, a school, a carrier),
// - the connection is a line of its own (home or office internet). On a phone carrier, a VPN or
//   anything we can't tell, thousands share one address, so there must also be something in common
//   that few others have: the same ad click, or a product hardly anyone looks at.
//
// A match is "likely", never treated as certain: it joins the visits into one journey, but is kept out of ad audiences
// (CERTAIN below), and out of Klaviyo until its kind has proved itself (lib/match-gate.ts), and the dashboard says "likely". It is checked by what happens next:
// the same email on both browsers confirms it, a different email or the old browser coming back takes
// it apart. When too many turn out wrong, new matching stops by itself.
//
// The same phone in two places: Facebook and Instagram open links in a browser of their own, which shares nothing with
// Safari or Chrome. A new browser is also matched to one on the same phone and connection where one of the two is such an app,
// when they were used within a day of each other and share the ad click or a product page (on a shared address: the ad
// click). Both stay in use, so the earlier one coming back proves nothing here.
//
// The internet address itself is never stored, only a keyed hash that can be compared, for 60 days.
// Nothing is learned or matched where the visitor refused marketing, or in Europe, where this needs a yes first.
import { createHmac } from "node:crypto";
import { reverse } from "node:dns/promises";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import type { IncomingBatch } from "./events";
import { ipKey } from "./internal-traffic";
import { trackingConfig } from "./tracking-config";

const DAY = 86_400_000;
/** How far back a home connection counts (its address changes hands slowly), and a shared one. */
const OWN_LINE_DAYS = 30, SHARED_DAYS = 7;
/** More different shoppers than this on one connection in 30 days: a crowd. */
export const CROWD = 6;
/** A product seen by at most this share of visitors says something about who is looking. */
const RARE_SHARE = 0.02;
const KEEP_DAYS = 60;
/** Stop making new matches when more than this share of the checked ones were wrong. */
const MAX_WRONG = 0.1, MIN_CHECKED = 20;
/** Needs a yes first there (GDPR), so nobody is recognized by signals. */
export const EUROPE = new Set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH".split(" "));

/** SQL, with the visitor as v: this browser belongs to its person by something the shopper told us, not by a likely match. */
export const CERTAIN = Prisma.sql`(v."saidEmail" IS NOT NULL OR (v."matchState" IS DISTINCT FROM 'likely'
  AND NOT EXISTS (SELECT 1 FROM "Visitor" lm WHERE lm."matchOf" = v.id AND lm."matchState" = 'likely')))`;

/** SQL, with the person as p: none of their browsers refused marketing. A refusal (or the browser's Global Privacy Control
 *  signal) on one browser covers every browser we join to it. */
export const NOT_REFUSED = Prisma.sql`NOT EXISTS (SELECT 1 FROM "Visitor" rv JOIN "WebSession" rs ON rs."visitorId" = rv.id
  WHERE rv."personId" = p.id AND rs.marketing IS FALSE)`;

export const likelyName = (name: string | null, likely: unknown) => (name && likely ? `${name} (likely)` : name);

function hash(kind: string, value: string): string | null {
  const secret = process.env.CONNECTIONS_SECRET || (process.env.NODE_ENV === "production" ? "" : "dev-only-connections-secret");
  return secret ? createHmac("sha256", secret).update(`${kind}:${value}`).digest("hex").slice(0, 40) : null;
}
export const netKeyOf = (ip: string) => hash("net", ipKey(ip));

/** Phone model where the browser names it (in-app browsers, older Android); Chrome only says "K". */
function modelOf(ua: string): string {
  return /FBDV\/([^;\]]+)/.exec(ua)?.[1] ?? /Android [\d.]+; ([^;)]+?)(?: Build\/|\))/.exec(ua)?.[1] ?? "";
}
const familyOf = (ua: string) => /FBAN|FBAV/.test(ua) ? "facebook" : /Instagram/.test(ua) ? "instagram" : /TikTok|musical_ly/i.test(ua) ? "tiktok"
  : /Edg(?:A|iOS)?\//.test(ua) ? "edge" : /FxiOS|Firefox\//.test(ua) ? "firefox" : /OPR\//.test(ua) ? "opera" : /SamsungBrowser\//.test(ua) ? "samsung" : /CriOS|Chrome\//.test(ua) ? "chrome" : /Safari\//.test(ua) ? "safari" : "other";
const osOf = (ua: string) => /iPhone|iPod/.test(ua) ? "iphone" : /iPad/.test(ua) ? "ipad" : /Android/.test(ua) ? "android" : /Mac OS X/.test(ua) ? "mac" : /Windows/.test(ua) ? "windows" : /CrOS/.test(ua) ? "chromeos" : /Linux/.test(ua) ? "linux" : "other";
export function browserVersion(ua: string): number | null {
  const m = /(?:FBAV|Edg|EdgA|EdgiOS|FxiOS|Firefox|OPR|SamsungBrowser|CriOS|Chrome|Version)\/(\d+)/.exec(ua);
  return m ? Number(m[1]) : null;
}

/** What makes this device this device; `start` is what the visit's first message said about it. Null when too little was reported. */
type Start = Record<string, unknown> | undefined;
export function deviceSignature(b: IncomingBatch, ua: string, start?: Start): string | null {
  const p = start ?? (b.e.find((e) => e.t === "session_start")?.p as Start);
  const num = (v: unknown) => (typeof v === "number" && v > 0 && v < 100_000 ? v : null);
  const w = num(p?.sw), h = num(p?.sh);
  if (!ua || !w || !h || typeof b.tz !== "string" || !b.tz || typeof b.lang !== "string" || !b.lang) return null;
  // turned sideways, a phone reports its sides the other way round
  return [osOf(ua), familyOf(ua), modelOf(ua), Math.min(w, h), Math.max(w, h), num(p?.hc) ?? 0, b.tz.slice(0, 60), b.lang.slice(0, 20).toLowerCase()].join("|");
}

const CARRIER = /tmodns|myvzw|mycingular|mobile|wireless|cellular|sprintpcs|spcsdns|wwan|gprs|\blte\b|\b[45]g\b|cgnat|\bnat\d*\b|vpn|proxy|relay|\btor\b|amazonaws|googleusercontent|cloud|hosting|server|vultr|linode|digitalocean/i;
/** IPv6: each home, and each phone on a carrier, has a network (/64) to itself, which is what we compare. Only relays, VPNs and
 *  data centers put many people behind one; without the provider's name we can't tell. */
export const ownLine6 = (network: string | null | undefined) => !!network && !/cloudflare|akamai|fastly|amazon|aws|google (?!fiber)|google$|microsoft|oracle|apple|digitalocean|linode|vultr|ovh|hetzner|leaseweb|m247|datacamp|zscaler|netskope|host|cloud|vpn|proxy|server|data ?cent|colo\b/i.test(network);
/** Is this a line of its own? Internet providers name each home line after its address (c-73-1-2-3.hsd1.ca.comcast.net). */
export function ownLine(ip: string, names: string[]): boolean {
  if (ip.includes(":")) return false;
  const parts = ip.split(".").map(Number);
  const hex = parts.map((p) => p.toString(16).padStart(2, "0")).join("");
  return names.some((raw) => {
    const name = raw.toLowerCase();
    if (CARRIER.test(name)) return false;
    if (name.includes(hex)) return true;
    const found = (name.match(/\d+/g) ?? []).map(Number).join(".");
    return `.${found}.`.includes(`.${parts.join(".")}.`) || `.${found}.`.includes(`.${[...parts].reverse().join(".")}.`);
  });
}
async function isOwnLine(ip: string, network?: string | null): Promise<boolean> {
  if (ip.includes(":")) return ownLine6(network);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string[]>((r) => { timer = setTimeout(() => r([]), 1500); });
  try { return ownLine(ip, await Promise.race([reverse(ip).catch(() => []), late])); } finally { clearTimeout(timer); }
}

export type Earlier = { id: string; group: string; lastSeen: Date; version: number | null; sameClick: boolean; rareProduct: boolean };
/** The one earlier browser this must be, or null. Pure, so every rule is tested. */
export function pickEarlier(cands: Earlier[], now: { firstSeen: Date; version: number | null }, net: { own: boolean; shoppers: number }): Earlier | null {
  if (net.shoppers > CROWD) return null;
  const since = now.firstSeen.getTime() - (net.own ? OWN_LINE_DAYS : SHARED_DAYS) * DAY;
  const fits = cands.filter((c) => c.lastSeen < now.firstSeen && c.lastSeen.getTime() >= since
    && !(c.version !== null && now.version !== null && c.version > now.version)
    && (net.own || c.sameClick || c.rareProduct));
  if (!fits.length || new Set(fits.map((c) => c.group)).size > 1) return null;
  return fits.reduce((a, c) => (c.lastSeen > a.lastSeen ? c : a));
}

/** Facebook, Instagram, TikTok: a browser inside an app. */
export const inApp = (ua: string) => ["facebook", "instagram", "tiktok"].includes(familyOf(ua));
export type OnPhone = { id: string; group: string; lastSeen: Date; app: boolean; sameClick: boolean; sameProduct: boolean };
/** The one browser on the same phone that this app browser (or the browser next to the app) belongs with. Pure. */
export function pickOnPhone(cands: OnPhone[], now: { at: Date; app: boolean }, net: { own: boolean; shoppers: number }): OnPhone | null {
  if (net.shoppers > CROWD) return null;
  // Everyone with this phone on this connection counts against a match, whether or not they share anything else.
  if (new Set(cands.map((c) => c.group)).size !== 1) return null;
  const fits = cands.filter((c) => (c.app || now.app) && now.at.getTime() - c.lastSeen.getTime() <= DAY && (c.sameClick || (net.own && c.sameProduct)));
  return fits.length ? fits.reduce((a, c) => (c.lastSeen > a.lastSeen ? c : a)) : null;
}

/** Town and provider of a visit, outside Europe. */
export async function savePlace(sessionId: string, country: string | null, p: { city?: string | null; region?: string | null; network?: string | null }) {
  if (country && EUROPE.has(country.toUpperCase())) return;
  await prisma.webSession.updateMany({ where: { id: sessionId, city: null }, data: { city: p.city ?? null, region: p.region ?? undefined, network: p.network ?? null } });
}

type Signals = { visitorId: string; sessionId: string; batch: IncomingBatch; ua: string; ip: string | null; country: string | null; network?: string | null; proof: boolean };

async function allowedHere(s: Signals) {
  return !(s.country && EUROPE.has(s.country.toUpperCase())) && (await trackingConfig()).signalMatch;
}

/** This visit came with an address we have not noted for this browser since the visit began. */
export async function addressIsNew(s: Signals, startedAt: Date): Promise<boolean> {
  const netKey = s.ip ? netKeyOf(s.ip) : null;
  if (!netKey) return false;
  const seen = await prisma.visitorNet.findUnique({ where: { netKey_visitorId: { netKey, visitorId: s.visitorId } }, select: { lastSeen: true } });
  return !seen || seen.lastSeen < startedAt;
}

/** Remember this browser's device and connection, so it can be found again after its ID is gone. */
export async function learnSignals(s: Signals) {
  if (!s.proof || !(await allowedHere(s))) return;
  const start = await prisma.event.findFirst({ where: { sessionId: s.sessionId, type: "session_start" }, orderBy: { ts: "asc" }, select: { props: true } });
  const sig = deviceSignature(s.batch, s.ua, (start?.props ?? undefined) as Start);
  const deviceKey = sig && hash("device", sig);
  // os, screen, processor, time zone and language, without the browser's name or the model only some browsers tell
  const phoneKey = sig && /^(iphone|android)\|/.test(sig) ? hash("phone", sig.split("|").filter((_, i) => i !== 1 && i !== 2).join("|")) : null;
  if (deviceKey) await prisma.visitor.updateMany({ where: { id: s.visitorId, OR: [{ deviceKey: null }, { deviceKey: { not: deviceKey } }, ...(phoneKey ? [{ phoneKey: null }] : [])] }, data: { deviceKey, phoneKey } });
  const netKey = s.ip ? netKeyOf(s.ip) : null;
  if (!netKey) return;
  const now = new Date();
  await prisma.$executeRaw`INSERT INTO "VisitorNet" ("netKey", "visitorId", "firstSeen", "lastSeen") VALUES (${netKey}, ${s.visitorId}, ${now}, ${now})
    ON CONFLICT ("netKey", "visitorId") DO UPDATE SET "lastSeen" = EXCLUDED."lastSeen"`;
}

/** Product pages and how many visitors opened them in 14 days; read at most once an hour. */
let popular: { at: number; total: number; by: Map<string, number> } | null = null;
async function popularity() {
  if (popular && Date.now() - popular.at < 3_600_000) return popular;
  const since = new Date(Date.now() - 14 * DAY);
  const rows = await prisma.$queryRaw<{ path: string; n: number }[]>`
    SELECT e.path, COUNT(DISTINCT e."visitorId")::int n FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
     WHERE e.type = 'product_viewed' AND e.ts >= ${since} AND e.path IS NOT NULL AND NOT s."isBot" GROUP BY 1`;
  const [t] = await prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(DISTINCT "visitorId")::int n FROM "WebSession" WHERE "startedAt" >= ${since} AND NOT "isBot"`;
  popular = { at: Date.now(), total: t?.n ?? 0, by: new Map(rows.map((r) => [r.path, r.n])) };
  return popular;
}

const trust = new Map<string, { at: number; ok: boolean }>();
/** Matching goes on only while what we learn afterwards keeps agreeing with it. */
export const trustworthy = (c: { confirmed: number; wrong: number }) => c.confirmed + c.wrong < MIN_CHECKED || c.wrong / (c.confirmed + c.wrong) <= MAX_WRONG;
export async function matchCounts(via: "cleared" | "app") {
  // matches made before "matchVia" existed were all after cleared cookies
  const rows = await prisma.visitor.groupBy({ by: ["matchState"], where: { matchState: { not: null }, ...(via === "app" ? { matchVia: "app" } : { OR: [{ matchVia: null }, { matchVia: "cleared" }] }) }, _count: true });
  const of = (k: string) => rows.find((r) => r.matchState === k)?._count ?? 0;
  const c = { likely: of("likely"), confirmed: of("confirmed"), wrong: of("wrong"), undone: of("undone") };
  const tests = await prisma.webSession.groupBy({ by: ["matchTest"], where: { startedAt: { gte: new Date(Date.now() - 30 * DAY) }, matchTest: { not: null } }, _count: true });
  const t = (k: string) => tests.find((r) => r.matchTest === k)?._count ?? 0;
  const test = { right: t("right"), wrong: t("wrong"), none: t("none") };
  // the replay test is about cleared cookies only
  return { ...c, test, trusted: trustworthy(c) && (via === "app" || trustworthy({ confirmed: test.right, wrong: test.wrong })) };
}
async function trusted(via: "cleared" | "app") {
  let t = trust.get(via);
  if (!t || Date.now() - t.at > 600_000) trust.set(via, (t = { at: Date.now(), ok: (await matchCounts(via)).trusted }));
  return t.ok;
}

/** Everything on this connection with this device, and the one earlier browser the rules pick from it.
 *  `self`: this browser's own earlier visits take part as well, as last seen then (testMatch). */
async function find(s: Signals, me: { deviceKey: string; at: Date }, self: Date | null): Promise<{ hit: Earlier; own: boolean } | null> {
  const netKey = s.ip && netKeyOf(s.ip);
  if (!netKey) return null;
  const since = new Date(me.at.getTime() - OWN_LINE_DAYS * DAY);
  const onNet = (await prisma.$queryRaw<{ id: string; grp: string; deviceKey: string | null; lastSeen: Date; learned: Date }[]>`
    SELECT v.id, COALESCE(v."personId", v.id) grp, v."deviceKey", v."lastSeen", n."firstSeen" learned FROM "VisitorNet" n JOIN "Visitor" v ON v.id = n."visitorId"
     WHERE n."netKey" = ${netKey} AND n."lastSeen" >= ${since} AND v.internal IS NULL
       AND EXISTS (SELECT 1 FROM "WebSession" w WHERE w."visitorId" = v.id AND NOT w."isBot")
     LIMIT 200`).flatMap((v) => (v.id !== s.visitorId ? [v] : self && v.learned < me.at ? [{ ...v, lastSeen: self }] : []));
  const same = onNet.filter((v) => v.deviceKey === me.deviceKey);
  const shoppers = new Set(onNet.map((v) => v.grp)).size;
  if (!same.length || shoppers > CROWD) return null;

  const ids = same.map((v) => v.id);
  const [own, visits, here] = await Promise.all([
    isOwnLine(s.ip!, s.network),
    prisma.webSession.findMany({ where: { visitorId: { in: ids }, id: { not: s.sessionId } }, select: { visitorId: true, clickId: true, userAgent: true }, orderBy: { startedAt: "desc" }, take: 500 }),
    prisma.webSession.findUnique({ where: { id: s.sessionId }, select: { clickId: true } }),
  ]);
  const shared = new Set<string>();
  if (!own) {
    const seen = await prisma.event.findMany({ where: { sessionId: s.sessionId, type: "product_viewed", path: { not: null } }, select: { path: true }, take: 100 });
    const p = seen.length ? await popularity() : null;
    const rare = p ? [...new Set(seen.map((e) => e.path!))].filter((x) => p.total >= 500 && (p.by.get(x) ?? 0) / p.total <= RARE_SHARE) : [];
    if (rare.length) {
      const both = await prisma.$queryRaw<{ visitorId: string }[]>`
        SELECT DISTINCT e."visitorId" FROM "WebSession" w JOIN "Event" e ON e."sessionId" = w.id
         WHERE w."visitorId" IN (${Prisma.join(ids)}) AND w.id <> ${s.sessionId} AND e.type = 'product_viewed' AND e.path IN (${Prisma.join(rare)})`;
      for (const r of both) shared.add(r.visitorId);
    }
  }
  const cands = same.map((v): Earlier => {
    const vs = visits.filter((x) => x.visitorId === v.id);
    return { id: v.id, group: v.grp, lastSeen: v.lastSeen, version: browserVersion(vs[0]?.userAgent ?? ""), sameClick: !!here?.clickId && vs.some((x) => x.clickId === here.clickId), rareProduct: shared.has(v.id) };
  });
  const hit = pickEarlier(cands, { firstSeen: me.at, version: browserVersion(s.ua) }, { own, shoppers });
  return hit && { hit, own };
}

/** For a browser on its first visit that nothing else has recognized: find the shopper it was before. */
export async function matchVisitor(s: Signals): Promise<string | null> {
  if (!s.ip || !(s.proof || s.batch.e.some((e) => e.t === "product_viewed" || e.t === "campaign_click")) || !(await allowedHere(s))) return null;
  const me = await prisma.visitor.findUnique({ where: { id: s.visitorId }, select: { personId: true, deviceKey: true, phoneKey: true, matchState: true, firstSeen: true } });
  if (!me?.deviceKey || me.personId || me.matchState) return null;
  const mine = await prisma.webSession.findMany({ where: { visitorId: s.visitorId }, select: { id: true, human: true }, take: 2 });
  if (mine.length !== 1 || mine[0].id !== s.sessionId || mine[0].human === false) return null; // only a first visit, by a person
  const found = await find(s, { deviceKey: me.deviceKey, at: me.firstSeen }, null);
  if (!found) return me.phoneKey ? matchOnPhone(s, { phoneKey: me.phoneKey, at: me.firstSeen }) : null;
  if (!(await trusted("cleared"))) return null;
  const { hit, own } = found;
  const why = [
    own ? "Same home or office internet connection" : "Same internet address",
    "Same device: model, screen, processor, language, time zone and browser",
    "The earlier browser was not seen again before this one appeared",
    ...(hit.sameClick ? ["Came from the very same ad click"] : []),
    ...(hit.rareProduct ? ["Looked at the same product, one few shoppers open"] : []),
  ];
  return join(s.visitorId, hit.id, why, "cleared");
}

/** An app's own browser and the phone's browser, on one phone. */
async function matchOnPhone(s: Signals, me: { phoneKey: string; at: Date }): Promise<string | null> {
  const netKey = netKeyOf(s.ip!);
  if (!netKey) return null;
  const since = new Date(me.at.getTime() - SHARED_DAYS * DAY);
  const onNet = await prisma.$queryRaw<{ id: string; grp: string; phoneKey: string | null; lastSeen: Date; ua: string | null }[]>`
    SELECT v.id, COALESCE(v."personId", v.id) grp, v."phoneKey", v."lastSeen", w.ua FROM "VisitorNet" n JOIN "Visitor" v ON v.id = n."visitorId"
      JOIN LATERAL (SELECT w."userAgent" ua FROM "WebSession" w WHERE w."visitorId" = v.id AND NOT w."isBot" ORDER BY w."startedAt" DESC LIMIT 1) w ON true
     WHERE n."netKey" = ${netKey} AND n."lastSeen" >= ${since} AND v.id <> ${s.visitorId} AND v.internal IS NULL LIMIT 200`;
  const same = onNet.filter((v) => v.phoneKey === me.phoneKey);
  if (!same.length || !(inApp(s.ua) || same.some((v) => inApp(v.ua ?? "")))) return null;
  const ids = same.map((v) => v.id);
  const [own, clicks, products] = await Promise.all([
    isOwnLine(s.ip!, s.network),
    prisma.$queryRaw<{ visitorId: string }[]>`SELECT DISTINCT o."visitorId" FROM "WebSession" m JOIN "WebSession" o ON o."clickId" = m."clickId"
       WHERE m.id = ${s.sessionId} AND m."clickId" IS NOT NULL AND o."visitorId" IN (${Prisma.join(ids)})`,
    prisma.$queryRaw<{ visitorId: string }[]>`SELECT DISTINCT o."visitorId" FROM "WebSession" w JOIN "Event" o ON o."sessionId" = w.id AND o.type = 'product_viewed'
       WHERE w."visitorId" IN (${Prisma.join(ids)}) AND o.ts >= ${new Date(me.at.getTime() - DAY)} AND o.path IN (SELECT path FROM "Event" WHERE "sessionId" = ${s.sessionId} AND type = 'product_viewed')`,
  ]);
  const has = (rows: { visitorId: string }[], id: string) => rows.some((r) => r.visitorId === id);
  const hit = pickOnPhone(same.map((v) => ({ id: v.id, group: v.grp, lastSeen: v.lastSeen, app: inApp(v.ua ?? ""), sameClick: has(clicks, v.id), sameProduct: has(products, v.id) })),
    { at: me.at, app: inApp(s.ua) }, { own, shoppers: new Set(onNet.map((v) => v.grp)).size });
  if (!hit || !(await trusted("app"))) return null;
  return join(s.visitorId, hit.id, [
    "Same phone on the same internet connection, within a day",
    hit.app ? "Came first inside an app (Facebook, Instagram or TikTok), then in the phone's own browser" : "Seen first in the phone's own browser, then inside an app (Facebook, Instagram or TikTok)",
    hit.sameClick ? "Came from the very same ad click" : "Looked at the same product in both",
  ], "app");
}

/** The accuracy test, on real shoppers whose answer we know: when a browser that still has its ID comes back, work
 *  out who the rules would have said it was without the ID. A visit can show two addresses (IPv6 through the store's route, IPv4
 *  straight to us), and real matching tries both, so "none" may still become an answer. Changes nothing but the visit's matchTest. */
export async function testMatch(s: Signals) {
  if (!s.ip || !s.proof || !(await allowedHere(s))) return;
  const visit = await prisma.webSession.findUnique({ where: { id: s.sessionId }, select: { startedAt: true, human: true, matchTest: true } });
  const before = visit && await prisma.webSession.findFirst({ where: { visitorId: s.visitorId, startedAt: { lt: visit.startedAt }, isBot: false }, orderBy: { startedAt: "desc" }, select: { endedAt: true } });
  if (!visit || visit.human === false || (visit.matchTest && visit.matchTest !== "none") || !before || before.endedAt >= visit.startedAt) return;
  const me = await prisma.visitor.findUnique({ where: { id: s.visitorId }, select: { deviceKey: true, personId: true } });
  if (!me?.deviceKey) return; // first seen before we learned devices: nothing to test yet
  // no address noted on an earlier visit: a missing match would say nothing about the rules
  if (!(await prisma.visitorNet.findFirst({ where: { visitorId: s.visitorId, firstSeen: { lt: visit.startedAt } }, select: { netKey: true } }))) return;
  const found = await find(s, { deviceKey: me.deviceKey, at: visit.startedAt }, before.endedAt);
  const group = me.personId ?? s.visitorId;
  await prisma.webSession.update({ where: { id: s.sessionId }, data: { matchTest: !found ? "none" : found.hit.group === group ? "right" : "wrong" } });
}

/** Join both browsers into one person, marked as a likely match. */
async function join(visitorId: string, earlierId: string, why: string[], via: "cleared" | "app"): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    // lock the earlier browser, so two new ones matched at the same moment share one person
    const [old] = await tx.$queryRaw<{ personId: string | null }[]>`SELECT "personId" FROM "Visitor" WHERE id = ${earlierId} FOR UPDATE`;
    if (!old) return null;
    const personId = old.personId ?? (await tx.person.create({ data: {} })).id;
    const mine = await tx.visitor.updateMany({ where: { id: visitorId, personId: null, matchState: null }, data: { personId, matchOf: earlierId, matchState: "likely", matchWhy: why, matchVia: via, matchedAt: new Date() } });
    if (!mine.count) { if (!old.personId) await tx.person.delete({ where: { id: personId } }); return null; }
    if (!old.personId) await tx.visitor.update({ where: { id: earlierId }, data: { personId } });
    return personId;
  });
}

/** Shopify says which customer clicked the email this visit came from (lib/shopify-email-clicks.ts): theirs, likely. */
export async function nameByClick(visitorId: string, emailHash: string): Promise<boolean> {
  const person = await prisma.person.upsert({ where: { emailHash }, create: { emailHash }, update: {}, select: { id: true } });
  const r = await prisma.visitor.updateMany({
    where: { id: visitorId, personId: null, matchState: null, saidEmail: null },
    data: { personId: person.id, matchOf: CLICK + emailHash, matchState: "likely", matchVia: "email", matchedAt: new Date(), matchWhy: ["Came from a Shopify email that, by Shopify's records, only this customer clicked in the seconds before"] },
  });
  return r.count > 0;
}
/** matchOf of a click match: this and the email hash, not another browser. */
export const CLICK = "click:";

/** A browser gave an email: check every likely match it is part of. linkVisitor has already moved it to that email's person. */
export async function settleMatches(visitorId: string, email: string) {
  const pairs = await prisma.visitor.findMany({ where: { matchState: "likely", matchOf: { not: null }, OR: [{ id: visitorId }, { matchOf: visitorId }] }, select: { id: true, matchOf: true, saidEmail: true } });
  for (const p of pairs) {
    if (p.matchOf!.startsWith(CLICK)) {
      await prisma.visitor.update({ where: { id: p.id }, data: { matchState: p.matchOf!.slice(CLICK.length) === email ? "confirmed" : "wrong" } });
      continue;
    }
    const otherId = p.id === visitorId ? p.matchOf! : p.id;
    const other = await prisma.visitor.findUnique({ where: { id: otherId }, select: { saidEmail: true } });
    if (!other?.saidEmail) continue; // the other one never said who they are: still only likely
    await prisma.visitor.update({ where: { id: p.id }, data: { matchState: other.saidEmail === email ? "confirmed" : "wrong" } });
  }
}

/** The earlier browser is back, so its ID was never cleared: they are two browsers. Take likely matches to it apart. */
export async function undoIfBack(visitorId: string, at: Date) {
  const pairs = await prisma.visitor.findMany({ where: { matchOf: visitorId, matchState: "likely", NOT: { matchVia: "app" }, firstSeen: { lt: at } }, select: { id: true, saidEmail: true } });
  for (const p of pairs) {
    // whichever of the two said who they are keeps the person; the other goes back to being on its own
    await prisma.visitor.update({ where: { id: p.id }, data: { matchState: "undone", ...(p.saidEmail ? {} : { personId: null }) } });
    if (p.saidEmail) await prisma.visitor.updateMany({ where: { id: visitorId, saidEmail: null }, data: { personId: null } });
  }
}

export async function pruneSignals() {
  const r = await prisma.visitorNet.deleteMany({ where: { lastSeen: { lt: new Date(Date.now() - KEEP_DAYS * DAY) } } });
  return { forgotten: r.count };
}
