// How likely a visit is a bot, 1-99, with the reasons in plain words.
//
// Some bots say what they are in their browser name (caught by parseUa). Others pretend to be a
// normal browser: a crawler posing as Chrome on a Mac, a headless "Lightpanda" browser, scrapers from
// rented servers. They load one page, run our pixel, and leave without doing anything a person does.
// So each visit gets points for bot-like behaviour and loses points for what only people do (moving
// the mouse, clicking, adding to cart, buying, an ad tap inside the Facebook app...). A visit at
// BOT_AT or above is a "likely bot": it gets isBot = true, so every count that leaves bots out (all of
// them: visits, bounce rate, funnels, Live now, recordings) leaves it out too.
//
// The live task "bot-score" (lib/live/scheduler.ts) scores every visit again once it has ended (the
// strongest signal, "never sent the leaving signals", is only known then), and the collector gives a
// first score the moment a visit starts, so a known bot pattern is kept out of Live now and the recorder.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";

import { BOT_AT, MAYBE_AT } from "./bot-levels";
export { BOT_AT, MAYBE_AT, botLabel } from "./bot-levels";

/** A visit is over (for scoring) once nothing has arrived for this long. */
const CLOSED_MS = 30 * 60_000;

// Bots and tools that name themselves. Kept here and used by parseUa (collector) too.
export const BOT_UA = /(bot\b|bot\/|bot;|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|preview|facebookexternalhit|bingpreview|python|curl|wget|httpclient|phantom|selenium|puppeteer|playwright|lightpanda|googleother|google-inspectiontool|amzn-user|bytespider|gptbot|chatgpt|oai-searchbot|claude-|claudebot|anthropic|perplexity|ccbot|petalbot|semrush|ahrefs|mj12|dataforseo|yandex|baiduspider|sogou|duckassist|go-http-client|okhttp|axios|node-fetch|undici|scrapy|java\/|libwww|httpx|aiohttp|apache-http|postman|insomnia|cypress|zgrab|masscan|nuclei|censys|shodan|screaming frog|sitebulb|sitecheck|monitor|checkly|datadog|newrelic|statuscake|gtmetrix|pagespeed|webpagetest)/i;

const SELLS_TO = new Set(["US", "CA"]);

/**
 * Proof of a person. A visit from today's pixel is counted only once one of these arrives: "moved" is the
 * first real mouse move, touch, wheel or key press (only trusted browser input, not a script's), and a
 * cart, checkout or email can't happen without one. Bots that load pages never send them.
 */
export const HUMAN_PROOF = new Set(["moved", "add_to_cart", "checkout_started", "checkout_completed", "identify"]);
const IN_APP = new Set(["Facebook", "Instagram", "TikTok"]);

/** Desktop Chrome updates itself every 4 weeks; Chrome 131 came out 2024-11-12. */
export function currentChrome(now = new Date()): number {
  return 131 + Math.floor((now.getTime() - Date.UTC(2024, 10, 12)) / (28 * 86_400_000));
}

export type BotSignals = {
  ua: string | null;
  browser: string | null;
  os: string | null;
  device: string | null;
  country: string | null;
  channel: string | null;
  referrer: string | null;
  clickId: boolean;
  bought: boolean;
  maxStep: number;
  engagedMs: number;
  pageviews: number;
  /** sent page_hidden or web_vitals: every real browser does when the page is left or hidden */
  hidden: boolean;
  clicks: number;
  scrolled: boolean;
  /** first real mouse move / touch / key (p.js "moved"); null for visits from before the pixel sent it */
  moved: boolean | null;
  /** p.js: navigator.webdriver (browser driven by software) */
  webdriver: boolean | null;
  identified: boolean;
  /** this browser had an earlier visit that looked human */
  returning: boolean;
  /** look-alike visits: same browser name and country in the last 24 h */
  cluster: { visitors: number; empty: number } | null;
  /** the visit has ended (nothing new for 30 min) */
  closed: boolean;
  /** marked a bot by its browser name when it arrived, before browser names were stored (2026-12-14) */
  knownBot?: boolean;
};

const KNOWN_BOT = "Marked as a bot by its browser name when it arrived";

export type BotScore = { score: number; why: string[] };

const chromeMajor = (ua: string | null) => Number(ua?.match(/Chrome\/(\d+)/)?.[1] ?? 0) || null;
const secs = (ms: number) => `${Math.round(ms / 1000)}s`;

/** The score and the reasons (most important first), from what we know about one visit. */
export function scoreVisit(s: BotSignals, now = new Date()): BotScore {
  const ua = s.ua ?? "";
  const named = ua.match(BOT_UA);
  if (named) return { score: 99, why: [`Calls itself "${named[0].replace(/[\/;]$/, "")}", a bot or scraping tool`] };
  if (s.knownBot) return { score: 99, why: [KNOWN_BOT] };
  if (s.webdriver) return { score: 99, why: ["The browser was controlled by software (webdriver)"] };
  if (s.bought) return { score: 1, why: ["Bought something"] };

  const add: [number, string][] = [];
  const sub: [number, string][] = [];
  // null = not stored (visits before 2026-12-14 18:00 UTC); "" = the browser really sent no name
  if (s.ua !== null && !ua.trim()) add.push([45, "Sent no browser name"]);
  else if ((s.browser ?? "Other") === "Other" && (s.os ?? "Other") === "Other") add.push([40, "Not a normal browser"]);

  if (!s.hidden) {
    if (s.closed) add.push([40, "Never sent the signals every real browser sends when a page is left"]);
    else add.push([15, "Hasn't sent the signals a real browser sends when a page is left (yet)"]);
  }
  if (s.cluster && s.cluster.visitors >= 25 && s.cluster.empty >= 0.85)
    add.push([35, `One of ${s.cluster.visitors.toLocaleString("en-US")} look-alike visitors in 24 hours (same browser and country), ${Math.round(s.cluster.empty * 100)}% of them did nothing`]);
  const cv = chromeMajor(ua);
  if (s.device === "desktop" && cv && !/Edg\/|OPR\//.test(ua) && cv <= currentChrome(now) - 8)
    add.push([15, `Chrome ${cv}, months out of date (computers update Chrome by themselves)`]);
  if (s.country && !SELLS_TO.has(s.country)) add.push([10, `From outside the US (${s.country})`]);
  if (s.channel === "direct" && !s.referrer && !s.returning && s.pageviews <= 1) add.push([5, "Typed-in address, first visit, one page"]);
  if (s.moved === false && s.closed) add.push([60, s.device === "desktop" ? "Never moved the mouse, scrolled or typed (not counted)" : "Never touched the screen (not counted)"]);

  if (s.maxStep >= 4) sub.push([45, s.maxStep >= 6 ? "Started checkout" : "Added to cart"]);
  if (s.identified) sub.push([40, "Known shopper (gave an email or phone)"]);
  if (s.moved) sub.push([20, "Moved the mouse or touched the screen"]);
  if (s.clicks > 0) sub.push([20, s.clicks === 1 ? "Clicked on the page" : `Clicked ${s.clicks} times`]);
  if (s.hidden && s.engagedMs >= 5000) sub.push([20, `Spent ${secs(s.engagedMs)} on the site`]);
  if (s.pageviews >= 3 && s.hidden) sub.push([10, `Saw ${s.pageviews} pages`]);
  if (s.returning) sub.push([25, "Came back after an earlier real visit"]);
  if (s.clickId && IN_APP.has(s.browser ?? "")) sub.push([25, `Tapped an ad inside the ${s.browser} app`]);
  else if (s.clickId) sub.push([10, "Came from an ad click"]);
  if (s.channel === "email" || s.channel === "sms") sub.push([15, "Came from an email or text"]);
  if (s.scrolled && s.hidden) sub.push([5, "Scrolled"]);

  const raw = 15 + add.reduce((a, [p]) => a + p, 0) - sub.reduce((a, [p]) => a + p, 0);
  const score = Math.max(1, Math.min(99, raw));
  // Reasons that pushed the score where it is, biggest first.
  const lead = score >= MAYBE_AT ? [...add, ...sub] : [...sub, ...add];
  const why = lead.sort((a, b) => b[0] - a[0]).map(([, w]) => w).slice(0, 4);
  return { score, why: why.length ? why : ["Nothing unusual"] };
}

// ---- look-alike groups, kept in memory for the collector's first score ----
const clusters = new Map<string, { visitors: number; empty: number }>();
let clustersAt = 0;
const clusterKey = (ua: string | null, country: string | null) => `${country ?? ""}|${ua ?? ""}`;
export function clusterOf(ua: string | null, country: string | null) {
  return clusters.get(clusterKey(ua, country)) ?? null;
}

async function refreshClusters(now: Date) {
  if (now.getTime() - clustersAt < 4 * 60_000 && clusters.size) return;
  const since = new Date(now.getTime() - 86_400_000);
  const rows = await prisma.$queryRaw<{ ua: string | null; country: string | null; v: number; empty: number }[]>`
    SELECT "userAgent" ua, country, COUNT(DISTINCT "visitorId")::int v,
           AVG(("engagedMs" = 0 AND "maxStep" < 4 AND pageviews <= 1)::int)::float empty
      FROM "WebSession" WHERE "startedAt" >= ${since} AND internal IS NULL
     GROUP BY 1, 2 HAVING COUNT(DISTINCT "visitorId") >= 25`;
  clusters.clear();
  for (const r of rows) clusters.set(clusterKey(r.ua, r.country), { visitors: r.v, empty: r.empty });
  clustersAt = now.getTime();
}

/** The first score, when a visit starts: only what is known then (browser, country, look-alikes). */
export function firstScore(v: { ua: string | null; browser: string | null; os: string | null; device: string | null; country: string | null; channel: string | null; referrer: string | null; clickId: boolean }, now = new Date()): BotScore {
  return scoreVisit({
    ...v, bought: false, maxStep: 1, engagedMs: 0, pageviews: 1, hidden: false, clicks: 0, scrolled: false, moved: null, webdriver: null,
    identified: false, returning: false, cluster: v.ua ? clusterOf(v.ua, v.country) : null, closed: false,
  }, now);
}

type Row = {
  id: string; visitorId: string; userAgent: string | null; browser: string | null; os: string | null; device: string | null; country: string | null;
  channel: string; referrer: string | null; clickId: string | null; orderId: string | null; maxStep: number; engagedMs: number; pageviews: number;
  endedAt: Date; internal: string | null; botScore: number | null; botWhy: string[] | null; isBot: boolean;
  human: boolean | null; hidden: boolean; clicks: number; scrolled: boolean; moved: boolean | null; webdriver: boolean | null; identified: boolean; cameBack: boolean;
};

/**
 * Scores visits again and saves the ones whose score changed. By default: visits of the last 2 days
 * that were not yet scored after they ended. With all = true: every visit in the window (backfill).
 */
export async function rescoreVisits(opts: { from?: Date; to?: Date; all?: boolean } = {}) {
  const now = new Date();
  await refreshClusters(now);
  const from = opts.from ?? new Date(now.getTime() - 2 * 86_400_000);
  const to = opts.to ?? now;
  const closedBefore = new Date(now.getTime() - CLOSED_MS);
  const pending = opts.all ? Prisma.empty : Prisma.sql`AND (s."botAt" IS NULL OR s."botAt" < s."endedAt" + interval '31 minutes')`;
  const rows = await prisma.$queryRaw<Row[]>`
    WITH s AS (
      SELECT s.* FROM "WebSession" s
       WHERE s."startedAt" >= ${from} AND s."startedAt" < ${to} AND s.internal IS NULL AND s.id NOT LIKE 'ck%' ${pending}
       LIMIT 20000),
    e AS (
      SELECT e."sessionId",
             bool_or(e.type IN ('page_hidden', 'web_vitals')) hidden,
             COUNT(*) FILTER (WHERE e.type = 'click')::int clicks,
             bool_or(e.type = 'scroll') scrolled,
             bool_or(e.type = 'moved') moved,
             bool_or(e.type = 'session_start' AND e.props ? 'wd') has_wd,
             bool_or(e.type = 'session_start' AND (e.props->>'wd') = '1') webdriver,
             bool_or(e.type = 'identify') identified
        FROM "Event" e
       WHERE e."sessionId" IN (SELECT id FROM s) AND e.ts >= ${new Date(from.getTime() - 3_600_000)}
         AND e.type IN ('page_hidden', 'web_vitals', 'click', 'scroll', 'moved', 'session_start', 'identify')
       GROUP BY 1)
    SELECT s.id, s."visitorId", s."userAgent", s.browser, s.os, s.device, s.country, s.channel, s.referrer, s."clickId", s."orderId",
           s."maxStep", s."engagedMs", s.pageviews, s."endedAt", s.internal, s."botScore", s."botWhy", s."isBot", s.human,
           COALESCE(e.hidden, false) hidden, COALESCE(e.clicks, 0) clicks, COALESCE(e.scrolled, false) scrolled,
           CASE WHEN e.has_wd THEN COALESCE(e.moved, false) END moved,
           CASE WHEN e.has_wd THEN e.webdriver END webdriver,
           COALESCE(e.identified, false) OR v."personId" IS NOT NULL identified,
           EXISTS (SELECT 1 FROM "WebSession" p WHERE p."visitorId" = s."visitorId" AND p."startedAt" < s."startedAt"
                      AND p."startedAt" > s."startedAt" - interval '90 days' AND NOT p."isBot" AND (p."engagedMs" > 0 OR p."maxStep" >= 4)) "cameBack"
      FROM s LEFT JOIN e ON e."sessionId" = s.id LEFT JOIN "Visitor" v ON v.id = s."visitorId"`;

  let changed = 0, bots = 0;
  const updates: { id: string; score: number; why: string[]; isBot: boolean }[] = [];
  const scoredAt = now;
  const touched: string[] = [];
  for (const r of rows) {
    const closed = r.endedAt < closedBefore;
    const { score, why } = scoreVisit({
      ua: r.userAgent, browser: r.browser, os: r.os, device: r.device, country: r.country, channel: r.channel, referrer: r.referrer,
      clickId: !!r.clickId, bought: !!r.orderId || r.maxStep >= 10, maxStep: r.maxStep, engagedMs: r.engagedMs, pageviews: r.pageviews,
      hidden: r.hidden, clicks: r.clicks, scrolled: r.scrolled, moved: r.human === true ? true : r.moved, webdriver: r.webdriver, identified: r.identified,
      returning: r.cameBack, cluster: r.userAgent ? clusterOf(r.userAgent, r.country) : null, closed,
      knownBot: r.userAgent === null && r.isBot && (r.botScore == null || r.botWhy?.[0] === KNOWN_BOT),
    }, now);
    // Today's pixel: no sign of a person = not counted, whatever the score. Older pixel: the score decides.
    const isBot = r.human === false || score >= BOT_AT;
    if (isBot) bots++;
    if (r.botScore !== score || r.isBot !== isBot) updates.push({ id: r.id, score, why, isBot });
    else if (closed) touched.push(r.id);
  }
  // One statement per 500 visits; only rows whose score or bot flag changed are rewritten.
  for (let i = 0; i < updates.length; i += 500) {
    const part = updates.slice(i, i + 500);
    const values = Prisma.join(part.map((u) => Prisma.sql`(${u.id}, ${u.score}::int, ${u.why}::text[], ${u.isBot}::boolean)`));
    changed += await prisma.$executeRaw`
      UPDATE "WebSession" w SET "botScore" = x.score, "botWhy" = x.why, "isBot" = x.bot, "botAt" = ${scoredAt}
        FROM (VALUES ${values}) AS x(id, score, why, bot) WHERE w.id = x.id AND w.internal IS NULL`;
  }
  // Ended visits whose score stayed the same: just note they were scored, so they are not read again.
  for (let i = 0; i < touched.length; i += 1000) {
    await prisma.$executeRaw`UPDATE "WebSession" SET "botAt" = ${scoredAt} WHERE id IN (${Prisma.join(touched.slice(i, i + 1000))})`;
  }
  return { scored: rows.length, changed, bots };
}

/** Every visit since our tracking began, a day at a time (once, then the live task keeps it current). */
export async function backfillBotScores(since = new Date("2026-12-09T00:00:00Z")) {
  const done = await prisma.setting.findUnique({ where: { key: "bot_score_backfill" } });
  if (done) return { skipped: "done" };
  let scored = 0, changed = 0, bots = 0;
  for (let d = since.getTime(); d < Date.now(); d += 86_400_000) {
    const r = await rescoreVisits({ from: new Date(d), to: new Date(d + 86_400_000), all: true });
    scored += r.scored; changed += r.changed; bots += r.bots;
  }
  await prisma.setting.create({ data: { key: "bot_score_backfill", value: { at: new Date().toISOString(), scored, bots } } });
  return { backfill: { scored, changed, bots } };
}

// ---- the recorder asks: is this visit a likely bot? (cached per process) ----
const known = new Map<string, boolean>();
export function rememberBot(sessionId: string, bot: boolean) {
  if (known.size > 20000) known.clear();
  known.set(sessionId, bot);
}
export async function sessionIsBot(sessionId: string): Promise<boolean> {
  const k = known.get(sessionId);
  if (k !== undefined) return k;
  // Only a clear bot is refused: a new visit is "not counted yet" until its first move, but its recording
  // must start at once (the first page snapshot), so it is kept and removed later if no person showed up.
  const r = await prisma.webSession.findUnique({ where: { id: sessionId }, select: { botScore: true, internal: true } });
  if (!r) return false;
  const bot = !r.internal && (r.botScore ?? 0) >= BOT_AT;
  rememberBot(sessionId, bot);
  return bot;
}
