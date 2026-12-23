// Turns pixel batches into visitors, sessions, events and touchpoints.
import { prisma } from "./db";
import { classifyLanding, platformOf } from "./channels";
import { EVENT_TYPES, STEP_OF, type IncomingBatch } from "./events";
import { linkVisitor, sha256, type Key } from "./identity";
import { trackingConfig } from "./tracking-config";
import { moneyOrNull } from "./clean";
import { isInternalIp, isReason, markSession, type Reason } from "./internal-traffic";
import { addressIsNew, learnSignals, savePlace, matchVisitor, testMatch, undoIfBack } from "./signal-match";
import { BOT_AT, BOT_UA, firstScore, rememberBot, HUMAN_PROOF } from "./bot-score";
const ID = /^[A-Za-z0-9_-]{8,64}$/;

export function parseUa(ua = "") {
  const device = /ipad|tablet/i.test(ua) ? "tablet" : /mobi|iphone|android/i.test(ua) ? "mobile" : "desktop";
  const browser = /FBAN|FBAV/.test(ua) ? "Facebook" : /Instagram/.test(ua) ? "Instagram" : /TikTok|musical_ly/i.test(ua) ? "TikTok" : /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Other";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Other";
  return { device, browser, os, isBot: BOT_UA.test(ua) };
}

const clip = (s: unknown, n = 2000) => (typeof s === "string" ? s.slice(0, n) : null);
const pathOf = (u?: string) => { try { return u ? new URL(u).pathname : null; } catch { return null; } };

export function validBatch(b: unknown): b is IncomingBatch {
  const x = b as IncomingBatch;
  return !!x && typeof x.v === "string" && ID.test(x.v) && typeof x.s === "string" && ID.test(x.s) && Array.isArray(x.e) && x.e.length > 0 && x.e.length <= 50;
}

const CLIENT = /^[A-Za-z0-9_.:-]{6,128}$/;

/** The identity keys a batch carries: Shopify's browser id, a Klaviyo email click, a logged-in customer, hashed email or phone. */
export function batchKeys(b: IncomingBatch): Key[] {
  const keys: Key[] = [];
  if (typeof b.ck === "string" && CLIENT.test(b.ck)) keys.push({ kind: "client", value: b.ck });
  for (const e of b.e) {
    if (e.t === "session_start" || e.t === "page_view") {
      try { const kx = e.url ? new URL(e.url).searchParams.get("_kx") : null; if (kx && kx.length < 300) keys.push({ kind: "kx", value: sha256(kx) }); } catch { /* not a url */ }
    }
    if (e.t === "link" && e.p && typeof (e.p as Record<string, unknown>).prev === "string") {
      const prev = (e.p as Record<string, unknown>).prev as string;
      if (prev !== b.v && /^[A-Za-z0-9_-]{8,64}$/.test(prev)) keys.push({ kind: "browser", value: prev });
    }
    if (e.t !== "identify" || !e.p) continue;
    const p = e.p as Record<string, unknown>;
    if (typeof p.emailHash === "string") keys.push({ kind: "email", value: p.emailHash });
    if (typeof p.phoneHash === "string") keys.push({ kind: "phone", value: p.phoneHash });
    if (typeof p.customerId === "string" || typeof p.customerId === "number") keys.push({ kind: "customer", value: String(p.customerId).replace(/\D/g, "") });
  }
  return keys;
}

/** Our earlier id for this browser (recovered in the browser) becomes a key that points at that visitor. */
async function rememberBrowsers(keys: Key[]) {
  const prev = keys.filter((k) => k.kind === "browser").map((k) => k.value);
  if (!prev.length) return;
  const known = await prisma.visitor.findMany({ where: { id: { in: prev } }, select: { id: true } });
  if (known.length) await prisma.identityKey.createMany({ data: known.map((v) => ({ kind: "browser", value: v.id, visitorId: v.id })), skipDuplicates: true });
}

export async function ingest(b: IncomingBatch, meta: { ua: string; country?: string | null; region?: string | null; city?: string | null; network?: string | null; ip?: string | null }) {
  const now = new Date();
  const ua = parseUa(meta.ua || b.ua);
  // Shopify's browser id is used only while its switch on the Tracking page is on.
  if (b.ck !== undefined && !(await trackingConfig()).shopifyBrowserId) b = { ...b, ck: undefined };
  // The Shopify pixel tells us which browser it is in Shopify's eyes. When our own cookie is gone
  // (its fallback id starts "ck"), carry on as the visitor that browser was last seen as.
  if (typeof b.ck === "string" && CLIENT.test(b.ck) && b.v.startsWith("ck")) {
    const k = await prisma.identityKey.findUnique({ where: { kind_value: { kind: "client", value: b.ck } }, select: { visitorId: true, personId: true } });
    const known = k?.visitorId ?? (k?.personId ? (await prisma.visitor.findFirst({ where: { personId: k.personId }, orderBy: { lastSeen: "desc" }, select: { id: true } }))?.id : null);
    if (known) b = { ...b, v: known };
  }
  // A "link" message carries only identity (the Shopify pixel's browser id); it is not an event.
  if (b.e.every((e) => e.t === "link")) {
    const keys = batchKeys(b);
    if (ua.isBot || !keys.length) return { accepted: 0 };
    await prisma.visitor.upsert({ where: { id: b.v }, create: { id: b.v, firstSeen: now, lastSeen: now }, update: {} });
    await rememberBrowsers(keys);
    await linkVisitor(b.v, keys);
    return { accepted: 0, linked: true };
  }
  const events = b.e.filter((e) => typeof e.t === "string" && EVENT_TYPES.has(e.t)).map((e) => {
    // Trust client time within 10 minutes of ours; events that waited in the browser for a
    // connection (q) may be up to a day old.
    const back = b.q ? 86_400_000 : 600_000;
    const ts = typeof e.ts === "number" && e.ts - now.getTime() < 600_000 && now.getTime() - e.ts < back ? new Date(e.ts) : now;
    return { ...e, ts };
  });
  if (!events.length) return { accepted: 0 };
  const first = events[0];
  // Counted only with proof of a person: the pixel sends "moved" on the first real mouse move, touch,
  // wheel or key press (lib/bot-score.ts). Pages that bots load and leave never get it, so they are
  // never counted, from the first moment, with no clean-up afterwards.
  const proof = events.some((e) => HUMAN_PROOF.has(e.t));
  const knowsMoves = events.some((e) => e.t === "session_start" && e.p && "wd" in e.p);
  const driven = events.some((e) => e.t === "session_start" && e.p && (e.p as Record<string, unknown>).wd === 1);

  const visitor = await prisma.visitor.upsert({ where: { id: b.v }, create: { id: b.v, firstSeen: first.ts, lastSeen: now }, update: { lastSeen: now }, select: { internal: true } });
  // The team's own visit (lib/internal-traffic.ts): a team browser, the page said so (theme editor,
  // preview, opened from admin, team address seen by the recorder), or a team address seen here.
  const said = events.map((e) => (e.t === "internal" ? e.p?.why : null)).find(isReason);
  const internal: Reason | null = (isReason(visitor.internal) ? visitor.internal : null) ?? said ?? ((await isInternalIp(meta.ip ?? null)) ? "ip" : null);

  let session = await prisma.webSession.findUnique({ where: { id: b.s } });
  if (!session) {
    const landing = events.find((e) => e.url)?.url ?? "";
    const c = classifyLanding({ url: landing, referrer: events.find((e) => e.ref !== undefined)?.ref ?? null });
    const q = (() => { try { return new URL(landing).searchParams; } catch { return new URLSearchParams(); } })();
    // Two batches of a brand-new session can arrive at the same moment (the page's first send
    // and a beacon). The second one finds the row the first just made instead of failing.
    // First bot score from what is known now (browser, country, look-alike visitors); the live task
    // "bot-score" works it out again with the whole visit once it has ended.
    const uaText = clip(meta.ua || b.ua, 400);
    const ref0 = clip(first.ref, 500);
    const bot = firstScore({ ua: uaText, browser: ua.browser, os: ua.os, device: ua.device, country: meta.country ?? null, channel: c.channel, referrer: ref0, clickId: !!c.clickId });
    if (bot.score >= BOT_AT || driven) rememberBot(b.s, true);
    // null: an older pixel that can't tell (judged by the bot score instead)
    const human = knowsMoves ? proof && !driven : null;
    const made = await prisma.webSession.create({ data: {
      id: b.s, visitorId: b.v, startedAt: first.ts, endedAt: first.ts, landingPage: pathOf(landing), referrer: clip(first.ref, 500),
      channel: c.channel, source: c.source, medium: c.medium, campaign: clip(c.campaign, 200), content: clip(c.content, 200), term: clip(c.term, 200),
      clickIdType: c.clickIdType, clickId: clip(c.clickId, 300), adId: clip(q.get("ad_id") || (c.channel === "meta_paid" ? q.get("utm_id") : null), 64),
      device: ua.device, browser: ua.browser, os: ua.os, country: meta.country ?? null, region: meta.region ?? null, isBot: ua.isBot || !!internal || driven || bot.score >= BOT_AT || human === false, internal, human,
      botScore: driven ? 99 : bot.score, botWhy: driven ? ["The browser was controlled by software (webdriver)"] : bot.why, botAt: now,
      marketing: typeof b.mk === "boolean" ? b.mk : null,
      userAgent: uaText, // Meta's Conversions API needs the browser for a website purchase (lib/adsignals)
    } }).catch((err: { code?: string }) => {
      if (err?.code !== "P2002") throw err;
      return null;
    });
    session = made ?? (await prisma.webSession.findUniqueOrThrow({ where: { id: b.s } }));
    // One ad click is one touchpoint: a tab reopened hours later still carries the same
    // gclid/fbclid in its address, which would otherwise count as a second click.
    const repeat = c.clickId ? await prisma.webSession.findFirst({ where: { visitorId: b.v, clickId: c.clickId.slice(0, 300), id: { not: b.s } }, select: { id: true } }) : null;
    if (made && !made.isBot && !repeat) {
      await prisma.touchpoint.create({ data: {
        personKey: b.v, visitorId: b.v, sessionId: b.s, ts: first.ts, channel: c.channel,
        platform: platformOf(c.channel),
        campaignId: clip(c.campaignId || c.campaign, 200), adsetId: clip(q.get("adset_id"), 64), adId: session.adId,
      } });
      const v = await prisma.visitor.findUnique({ where: { id: b.v }, select: { firstChannel: true } });
      if (!v?.firstChannel) await prisma.visitor.update({ where: { id: b.v }, data: { firstChannel: c.channel } });
    }
  }

  if (internal && !session.internal) await markSession(b.s, internal);
  // The first sign of a person: the visit is counted from now on (unless it is the team's or names itself a bot).
  if (proof && session.human === false) {
    await prisma.webSession.updateMany({ where: { id: b.s, human: false }, data: {
      human: true, isBot: !!session.internal || ua.isBot || (session.botScore ?? 0) >= 95,
    } });
    session = { ...session, human: true };
  }

  // A new ad or email click in the middle of a visit keeps the visit going (one recording) but is
  // still a touchpoint of its own, once per click id.
  if (!ua.isBot) for (const e of events) {
    if (e.t !== "campaign_click" || !e.url) continue;
    const c = classifyLanding({ url: e.url, referrer: e.ref ?? null });
    const q = (() => { try { return new URL(e.url).searchParams; } catch { return new URLSearchParams(); } })();
    const campaignId = clip(c.campaignId || c.campaign, 200);
    // kept on the event, so purchase uploads can still find a gclid/fbclid that arrived mid-visit
    if (c.clickId && c.clickIdType) e.p = { ...(e.p ?? {}), clickIdType: c.clickIdType, clickId: c.clickId.slice(0, 300) };
    const seen = c.clickId
      ? await prisma.webSession.findFirst({ where: { visitorId: b.v, clickId: c.clickId.slice(0, 300) }, select: { id: true } })
        ?? await prisma.event.findFirst({ where: { visitorId: b.v, type: "campaign_click", url: clip(e.url, 1000), ts: { lt: e.ts } }, select: { id: true } })
      : await prisma.touchpoint.findFirst({ where: { sessionId: b.s, channel: c.channel, campaignId }, select: { id: true } });
    if (seen) continue;
    await prisma.touchpoint.create({ data: {
      personKey: b.v, visitorId: b.v, sessionId: b.s, ts: e.ts, channel: c.channel, platform: platformOf(c.channel),
      campaignId, adsetId: clip(q.get("adset_id"), 64), adId: clip(q.get("ad_id") || (c.channel === "meta_paid" ? q.get("utm_id") : null), 64),
    } });
  }

  // The place arrives with the one message a visit sends through the store's own route, usually not its first.
  if (b.mk !== false && (meta.city || meta.network || (meta.region && !session.region))) await savePlace(b.s, session.country ?? meta.country ?? null, meta);

  // Several batches of one visit often land at the same moment (the checkout pixel sends the
  // purchase, the email and the page view separately). Each batch writes only what it saw, as
  // increments or "raise to", so a batch without the purchase can't wipe out the one with it.
  let maxStep = 1, pageviews = 0, engagedMs = 0, orderId: string | null = null, revenue: number | null = null;
  let rage = 0, dead = 0, errors = 0, exitPath = session.exitPath;
  for (const e of events) {
    maxStep = Math.max(maxStep, STEP_OF[e.t] ?? 0);
    if (e.t === "page_view") { pageviews++; exitPath = pathOf(e.url) ?? exitPath; }
    if (e.t === "rage_click") rage++;
    if (e.t === "dead_click") dead++;
    if (e.t === "js_error") errors++;
    if (e.t === "page_hidden" && typeof e.p?.engagedMs === "number") engagedMs += Math.min(1_800_000, Math.max(0, e.p.engagedMs));
    if (e.t === "checkout_completed" && e.p?.orderId) { orderId = String(e.p.orderId).replace(/\D/g, "").slice(0, 30) || null; revenue = moneyOrNull(e.p.value) || null; }
  }
  if (!ua.isBot) await rememberBrowsers(batchKeys(b)).then(() => linkVisitor(b.v, batchKeys(b))).catch((err) => console.error("[identity]", (err as Error).message));
  await prisma.event.createMany({ data: events.map((e) => ({ ts: e.ts, visitorId: b.v, sessionId: b.s, type: e.t, path: pathOf(e.url), url: clip(e.url, 1000), props: (e.p ?? undefined) as object | undefined })) });
  const last = events[events.length - 1].ts;
  // Consent can be withdrawn mid-visit: a "no" sticks for the rest of the visit.
  const marketing = b.mk === false ? false : session.marketing ?? (typeof b.mk === "boolean" ? b.mk : null);
  await prisma.webSession.update({ where: { id: b.s }, data: {
    endedAt: last > session.endedAt ? last : session.endedAt, pageviews: { increment: pageviews }, engagedMs: { increment: engagedMs },
    events: { increment: events.length }, exitPath, rageClicks: { increment: rage }, deadClicks: { increment: dead }, errors: { increment: errors }, marketing,
    ...(orderId ? { orderId, revenue } : {}),
  } });
  if (maxStep > session.maxStep) await prisma.webSession.updateMany({ where: { id: b.s, maxStep: { lt: maxStep } }, data: { maxStep } });
  // The purchase ties the order to this visitor (our own checkout pixel, no Shopify signal).
  if (orderId) await prisma.order.updateMany({ where: { id: orderId, visitorId: null }, data: { visitorId: b.v } });
  // Events that waited in the browser (q) say nothing about whether it is still in use now.
  if (!b.q && session.human !== false) await undoIfBack(b.v, events[events.length - 1].ts).catch((err) => console.error("[match]", (err as Error).message));
  // No browser ID, email or sign-in to go by? Look for the same shopper by connection and device.
  // Only once a person has shown up: most page loads are bots, and they must cost nothing here.
  if (!ua.isBot && !internal && !session.internal && session.human !== false && marketing !== false) {
    const signals = { visitorId: b.v, sessionId: b.s, batch: b, ua: meta.ua || b.ua || "", ip: meta.ip ?? null, country: meta.country ?? session.country, proof };
    // The message that proved a person often comes through the store's route without an address: the next one that has it counts.
    if (!proof && session.human) signals.proof = await addressIsNew(signals, session.startedAt);
    await testMatch(signals).then(() => learnSignals(signals)).then(() => matchVisitor(signals)).catch((err) => console.error("[match]", (err as Error).message));
  }
  return { accepted: events.length };
}

/** Join this visitor to the person with this email (kept for callers of the old name). */
export async function identify(visitorId: string, emailHash: string) {
  return linkVisitor(visitorId, [{ kind: "email", value: emailHash }]);
}
