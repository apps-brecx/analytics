// Turns pixel batches into visitors, sessions, events and touchpoints.
import { prisma } from "./db";
import { classifyLanding, platformOf } from "./channels";
import { EVENT_TYPES, STEP_OF, type IncomingBatch } from "./events";

const BOT = /(bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|preview|facebookexternalhit|bingpreview|python|curl|wget|httpclient|phantom|selenium|puppeteer|playwright)/i;
const ID = /^[A-Za-z0-9_-]{8,64}$/;

export function parseUa(ua = "") {
  const device = /ipad|tablet/i.test(ua) ? "tablet" : /mobi|iphone|android/i.test(ua) ? "mobile" : "desktop";
  const browser = /FBAN|FBAV/.test(ua) ? "Facebook" : /Instagram/.test(ua) ? "Instagram" : /TikTok|musical_ly/i.test(ua) ? "TikTok" : /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /FxiOS|Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Other";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Other";
  return { device, browser, os, isBot: BOT.test(ua) };
}

const clip = (s: unknown, n = 2000) => (typeof s === "string" ? s.slice(0, n) : null);
const pathOf = (u?: string) => { try { return u ? new URL(u).pathname : null; } catch { return null; } };

export function validBatch(b: unknown): b is IncomingBatch {
  const x = b as IncomingBatch;
  return !!x && typeof x.v === "string" && ID.test(x.v) && typeof x.s === "string" && ID.test(x.s) && Array.isArray(x.e) && x.e.length > 0 && x.e.length <= 50;
}

export async function ingest(b: IncomingBatch, meta: { ua: string; country?: string | null; region?: string | null }) {
  const now = new Date();
  const ua = parseUa(meta.ua || b.ua);
  const events = b.e.filter((e) => typeof e.t === "string" && EVENT_TYPES.has(e.t)).map((e) => {
    // trust client time only if it is within 10 minutes of ours (queued beacons)
    const ts = typeof e.ts === "number" && Math.abs(e.ts - now.getTime()) < 600_000 ? new Date(e.ts) : now;
    return { ...e, ts };
  });
  if (!events.length) return { accepted: 0 };
  const first = events[0];

  await prisma.visitor.upsert({ where: { id: b.v }, create: { id: b.v, firstSeen: first.ts, lastSeen: now }, update: { lastSeen: now } });

  let session = await prisma.webSession.findUnique({ where: { id: b.s } });
  if (!session) {
    const landing = events.find((e) => e.url)?.url ?? "";
    const c = classifyLanding({ url: landing, referrer: events.find((e) => e.ref !== undefined)?.ref ?? null });
    const q = (() => { try { return new URL(landing).searchParams; } catch { return new URLSearchParams(); } })();
    session = await prisma.webSession.create({ data: {
      id: b.s, visitorId: b.v, startedAt: first.ts, endedAt: first.ts, landingPage: pathOf(landing), referrer: clip(first.ref, 500),
      channel: c.channel, source: c.source, medium: c.medium, campaign: clip(c.campaign, 200), content: clip(c.content, 200), term: clip(c.term, 200),
      clickIdType: c.clickIdType, clickId: clip(c.clickId, 300), adId: clip(q.get("ad_id") || (c.channel === "meta_paid" ? q.get("utm_id") : null), 64),
      device: ua.device, browser: ua.browser, os: ua.os, country: meta.country ?? null, region: meta.region ?? null, isBot: ua.isBot,
    } });
    // One ad click is one touchpoint: a tab reopened hours later still carries the same
    // gclid/fbclid in its address, which would otherwise count as a second click.
    const repeat = c.clickId ? await prisma.webSession.findFirst({ where: { visitorId: b.v, clickId: c.clickId.slice(0, 300), id: { not: b.s } }, select: { id: true } }) : null;
    if (!ua.isBot && !repeat) {
      await prisma.touchpoint.create({ data: {
        personKey: b.v, visitorId: b.v, sessionId: b.s, ts: first.ts, channel: c.channel,
        platform: platformOf(c.channel),
        campaignId: clip(c.campaignId || c.campaign, 200), adsetId: clip(q.get("adset_id"), 64), adId: session.adId,
      } });
      const v = await prisma.visitor.findUnique({ where: { id: b.v }, select: { firstChannel: true } });
      if (!v?.firstChannel) await prisma.visitor.update({ where: { id: b.v }, data: { firstChannel: c.channel } });
    }
  }

  let maxStep = session.maxStep || 1, pageviews = session.pageviews, engagedMs = session.engagedMs, orderId = session.orderId, revenue = session.revenue;
  let rage = 0, dead = 0, errors = 0, exitPath = session.exitPath;
  for (const e of events) {
    maxStep = Math.max(maxStep, STEP_OF[e.t] ?? 0);
    if (e.t === "page_view") { pageviews++; exitPath = pathOf(e.url) ?? exitPath; }
    if (e.t === "rage_click") rage++;
    if (e.t === "dead_click") dead++;
    if (e.t === "js_error") errors++;
    if (e.t === "page_hidden" && typeof e.p?.engagedMs === "number") engagedMs += Math.min(1_800_000, Math.max(0, e.p.engagedMs));
    if (e.t === "checkout_completed" && e.p?.orderId) { orderId = String(e.p.orderId).replace(/\D/g, "").slice(0, 30) || null; revenue = (Number(e.p.value) || null) as never; }
    if (e.t === "identify" && typeof e.p?.emailHash === "string" && /^[a-f0-9]{64}$/.test(e.p.emailHash)) await identify(b.v, e.p.emailHash);
  }
  await prisma.event.createMany({ data: events.map((e) => ({ ts: e.ts, visitorId: b.v, sessionId: b.s, type: e.t, path: pathOf(e.url), url: clip(e.url, 1000), props: (e.p ?? undefined) as object | undefined })) });
  const last = events[events.length - 1].ts;
  await prisma.webSession.update({ where: { id: b.s }, data: { endedAt: last > session.endedAt ? last : session.endedAt, maxStep, pageviews, engagedMs, events: { increment: events.length }, orderId, revenue, exitPath, rageClicks: { increment: rage }, deadClicks: { increment: dead }, errors: { increment: errors } } });
  if (orderId) await prisma.order.updateMany({ where: { id: orderId, visitorId: null }, data: { visitorId: b.v } });
  return { accepted: events.length };
}

/** Join this visitor to the person with this email; merge persons if needed. */
export async function identify(visitorId: string, emailHash: string) {
  const person = await prisma.person.upsert({ where: { emailHash }, create: { emailHash }, update: {} });
  const v = await prisma.visitor.findUnique({ where: { id: visitorId }, select: { personId: true } });
  if (v?.personId && v.personId !== person.id) {
    await prisma.visitor.updateMany({ where: { personId: v.personId }, data: { personId: person.id } });
  } else if (!v?.personId) {
    await prisma.visitor.update({ where: { id: visitorId }, data: { personId: person.id } });
  }
}
