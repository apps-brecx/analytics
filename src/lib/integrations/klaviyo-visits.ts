// Site visits into Klaviyo. Each visit by a shopper Klaviyo already has a profile for becomes one
// "Visited Site" event on that profile, with what Klaviyo's own tracking does not know: where the
// visit came from (ad, campaign, email, search...), the landing page, every product and collection
// looked at, searches, cart and checkout progress, and time on site. Segments and flows can use it.
//
// Rules:
// - Only profiles Klaviyo already has (matched by hashed email, or by the Klaviyo click id in the
//   link they followed). We never create a Klaviyo profile, and never hold anyone's email address.
// - A likely match (cleared cookies, app and browser, Shopify email click) is sent only while that kind of match keeps
//   proving at least 95% right on real shoppers (lib/match-gate.ts); such a visit carries "Recognized By: Likely match".
// - Only visits where Shopify's marketing consent was not refused.
// - One event per visit (unique_id = our visit id), so re-sending is harmless. No per-product
//   "Viewed Product" events: Klaviyo's own onsite tracking sends those, and doubles would fire
//   browse-abandonment flows twice.
// - When an earlier anonymous browser joins a known shopper, its earlier visits are sent too
//   (how far back is a choice on the Tracking page), so the profile gets the history from before they identified.
// - Nothing is sent until "Send visits to Klaviyo" is switched on on the Tracking page.
import { prisma } from "../db";
import { channelLabel } from "../channels";
import { getConn } from "../connect/store";
import { linkVisitor, sha256 } from "../identity";
import { CERTAIN, NOT_REFUSED } from "../signal-match";
import { likelyEnough, matchGate, type Gate } from "../match-gate";
import { trackingConfig, type KlaviyoField } from "../tracking-config";
import { k } from "./klaviyo";

export const VISIT_METRIC = "Visited Site";
type Page<T> = { data: T[]; links?: { next?: string | null } };
type Prof = { id: string; attributes: { hashed_email?: string | null; updated?: string } };

async function mark(ok: boolean, rows: number, message: string | null) {
  await prisma.syncStatus.upsert({ where: { source: "klaviyo-visits" }, create: { source: "klaviyo-visits", ranAt: new Date(), ok, rows, message }, update: { ranAt: new Date(), ok, rows, message } });
}

/** Can we send? Needs the Klaviyo sign-in to include profiles:read and events:write (a Reconnect after this change). */
export async function klaviyoVisitsReady(): Promise<string | null> {
  const cfg = (await trackingConfig()).klaviyo;
  if (!cfg.sendVisits && !cfg.recognizeClicks) return "Klaviyo sync is off";
  const c = await getConn("klaviyo");
  if (!c.secrets.refreshToken && !c.secrets.apiKey && !process.env.KLAVIYO_API_KEY) return "Klaviyo is not connected";
  const scope = typeof c.meta.scope === "string" ? c.meta.scope : "";
  if (c.secrets.refreshToken && !(scope.includes("events:write") && scope.includes("profiles:read"))) return "waiting for Reconnect on the Connections page (Klaviyo needs to allow profiles:read and events:write)";
  return null;
}

/** Keep the map of Klaviyo profile id by hashed email up to date: everything changed since the last look. */
export async function syncKlaviyoProfiles(budgetMs = 90_000) {
  const stop = Date.now() + budgetMs;
  const st = await prisma.setting.findUnique({ where: { key: "klaviyo_profiles_since" } });
  let since = (st?.value as string) || "2000-01-01T00:00:00Z";
  let next: string | null = `/profiles/?${new URLSearchParams({ "fields[profile]": "updated", "additional-fields[profile]": "hashed_email", "page[size]": "100", sort: "updated", filter: `greater-than(updated,${since})` })}`;
  let n = 0;
  while (next && Date.now() < stop) {
    const j: Page<Prof> = await k(next);
    for (const p of j.data) {
      const h = p.attributes.hashed_email && /^[a-f0-9]{64}$/.test(p.attributes.hashed_email) ? p.attributes.hashed_email : null;
      const updatedAt = new Date(p.attributes.updated || Date.now());
      await prisma.klaviyoProfile.upsert({ where: { id: p.id }, create: { id: p.id, emailHash: h, updatedAt }, update: { emailHash: h, updatedAt } });
      if (p.attributes.updated && p.attributes.updated > since) since = p.attributes.updated;
      n++;
    }
    next = j.links?.next || null;
    // Save progress every page; step back a second so profiles sharing the last timestamp are not skipped.
    const safe = new Date(new Date(since).getTime() - 1000).toISOString().replace(/\.\d+Z$/, "Z");
    await prisma.setting.upsert({ where: { key: "klaviyo_profiles_since" }, create: { key: "klaviyo_profiles_since", value: safe }, update: { value: safe } });
  }
  return { profiles: n, done: !next };
}

/**
 * Visitors who arrived from a Klaviyo email carry its click id (_kx). Ask Klaviyo whose it is and
 * join the browser to that shopper's email, so even a first-time browser is known from the click.
 */
export async function resolveKlaviyoClicks(max = 40) {
  const rows = await prisma.$queryRaw<{ visitorId: string; url: string }[]>`
    SELECT DISTINCT ON (e."visitorId") e."visitorId", e.url FROM "Event" e
    LEFT JOIN "Visitor" v ON v.id = e."visitorId" LEFT JOIN "Person" p ON p.id = v."personId"
    WHERE e.type = 'session_start' AND e.ts >= now() - interval '6 hours' AND e.url LIKE '%_kx=%' AND p."emailHash" IS NULL
    ORDER BY e."visitorId", e.ts DESC LIMIT ${max}`;
  let linked = 0;
  for (const r of rows) {
    let kx: string | null = null;
    try { kx = new URL(r.url).searchParams.get("_kx"); } catch { continue; }
    if (!kx || kx.length > 300) continue;
    const j = await k<Page<Prof>>(`/profiles/?${new URLSearchParams({ filter: `equals(_kx,"${kx.replace(/"/g, "")}")`, "additional-fields[profile]": "hashed_email", "fields[profile]": "updated" })}`).catch((): Page<Prof> => ({ data: [] }));
    const p = j.data[0];
    const h = p?.attributes.hashed_email;
    if (!p || !h || !/^[a-f0-9]{64}$/.test(h)) continue;
    await prisma.klaviyoProfile.upsert({ where: { id: p.id }, create: { id: p.id, emailHash: h, updatedAt: new Date() }, update: { emailHash: h } });
    if (await linkVisitor(r.visitorId, [{ kind: "kx", value: sha256(kx) }, { kind: "email", value: h }])) linked++;
  }
  return { clicks: rows.length, linked };
}

type SessionRow = {
  id: string; profileId: string; startedAt: Date; endedAt: Date; landingPage: string | null; channel: string; source: string | null; medium: string | null;
  campaign: string | null; content: string | null; adId: string | null; device: string | null; browser: string | null; country: string | null;
  pageviews: number; engagedMs: number; maxStep: number; orderId: string | null; likely?: boolean;
};

/** What one visit becomes in Klaviyo. */
export function visitProperties(s: SessionRow, ev: { type: string; path: string | null; props: unknown }[], products: Map<string, { title: string; url: string; image: string | null }>, fields?: KlaviyoField[]) {
  const prods: { title: string; url: string; image: string | null }[] = [];
  const collections = new Set<string>(), searches = new Set<string>();
  for (const e of ev) {
    const p = (e.props ?? {}) as Record<string, unknown>;
    if (e.type === "product_viewed" && e.path) {
      const handle = e.path.split("/products/")[1]?.split("/")[0];
      const pr = handle ? products.get(handle) : null;
      if (pr && !prods.some((x) => x.url === pr.url)) prods.push(pr);
    }
    if (e.type === "collection_viewed" && typeof p.handle === "string") collections.add(p.handle.split("/")[0].slice(0, 80));
    if (e.type === "search_submitted" && typeof p.q === "string" && p.q.trim()) searches.add(p.q.trim().slice(0, 80));
  }
  const reached = (step: number) => s.maxStep >= step;
  const all = {
    Source: channelLabel(s.channel),
    "Source Detail": [s.source, s.medium].filter(Boolean).join(" / ") || null,
    Campaign: s.campaign, "Ad Content": s.content, "Ad ID": s.adId,
    "Landing Page": s.landingPage,
    "Pages Viewed": s.pageviews,
    "Products Viewed": prods.map((p) => p.title).slice(0, 20),
    "Product URLs": prods.map((p) => p.url).slice(0, 20),
    "First Product Viewed": prods[0]?.title ?? null,
    "First Product Image": prods[0]?.image ?? null,
    "Products Viewed Count": prods.length,
    "Collections Viewed": [...collections].slice(0, 20),
    Searches: [...searches].slice(0, 10),
    "Added To Cart": reached(4),
    "Started Checkout": reached(6),
    Purchased: reached(10) || Boolean(s.orderId),
    "Minutes On Site": Math.round(s.engagedMs / 6000) / 10,
    Device: s.device, Browser: s.browser, Country: s.country,
    "Visit Ended": s.endedAt.toISOString(),
  };
  if (!fields) return all;
  const on = new Set(fields);
  return Object.fromEntries(Object.entries(all).filter(([k]) => k === "Visit Ended" || on.has(FIELD_OF[k]))) as Partial<typeof all>;
}

/** Which switch on the Tracking page each Klaviyo property belongs to. */
const FIELD_OF: Record<string, KlaviyoField> = {
  Source: "source", "Source Detail": "source", Campaign: "source", "Ad Content": "source", "Ad ID": "source",
  "Landing Page": "landing",
  "Products Viewed": "products", "Product URLs": "products", "First Product Viewed": "products", "First Product Image": "products", "Products Viewed Count": "products",
  "Collections Viewed": "collections", Searches: "searches",
  "Added To Cart": "progress", "Started Checkout": "progress", Purchased: "progress",
  "Pages Viewed": "engagement", "Minutes On Site": "engagement",
  Device: "device", Browser: "device", Country: "device",
};

/** The visits still to send, with the profile each belongs to. */
export async function visitsToSend(gate: Gate, hours: number, max: number) {
  return prisma.$queryRaw<SessionRow[]>`
    SELECT s.id, kp.id "profileId", s."startedAt", s."endedAt", s."landingPage", s.channel, s.source, s.medium, s.campaign, s.content, s."adId",
           s.device, s.browser, s.country, s.pageviews, s."engagedMs", s."maxStep", s."orderId", NOT ${CERTAIN} likely
      FROM "Person" p
      JOIN LATERAL (SELECT k.id FROM "KlaviyoProfile" k WHERE k."emailHash" = p."emailHash" ORDER BY k."updatedAt" DESC LIMIT 1) kp ON true
      JOIN "Visitor" v ON v."personId" = p.id
      JOIN "WebSession" s ON s."visitorId" = v.id
     WHERE p."emailHash" IS NOT NULL AND s."klaviyoAt" IS NULL AND NOT s."isBot" AND s."marketing" IS NOT FALSE
       AND ${NOT_REFUSED} AND (${CERTAIN} OR ${likelyEnough(gate)})
       AND s."endedAt" < now() - interval '30 minutes' AND s."startedAt" > now() - (${hours}::int * interval '1 hour')
     ORDER BY s."startedAt" LIMIT ${max}`;
}

/** Send finished visits (30 minutes quiet) of shoppers Klaviyo knows. */
export async function sendVisits(max = 300) {
  const cfg = (await trackingConfig()).klaviyo;
  const hours = cfg.backfillDays * 24 + 2; // 0 = only visits from the last couple of hours
  const rows = await visitsToSend(await matchGate(), hours, max);
  if (!rows.length) return { sent: 0 };
  const events = await prisma.event.findMany({
    where: { sessionId: { in: rows.map((r) => r.id) }, type: { in: ["product_viewed", "collection_viewed", "search_submitted"] } },
    select: { sessionId: true, type: true, path: true, props: true }, orderBy: { ts: "asc" },
  });
  const handles = [...new Set(events.filter((e) => e.type === "product_viewed" && e.path).map((e) => e.path!.split("/products/")[1]?.split("/")[0]).filter(Boolean) as string[])];
  const found = handles.length ? await prisma.product.findMany({ where: { handle: { in: handles } }, select: { handle: true, title: true, imageUrl: true } }) : [];
  const products = new Map(found.map((p) => [p.handle!, { title: p.title, url: `https://syruvia.com/products/${p.handle}`, image: p.imageUrl }]));

  let sent = 0, failed = 0, lastError: string | null = null;
  for (const s of rows) {
    const props = visitProperties(s, events.filter((e) => e.sessionId === s.id), products, cfg.fields);
    try {
      await k("/events/", { method: "POST", body: { data: { type: "event", attributes: {
        properties: Object.fromEntries(Object.entries({ ...props, "Recognized By": s.likely ? "Likely match" : null }).filter(([, v]) => v !== null && v !== "")),
        time: s.startedAt.toISOString(), unique_id: s.id,
        metric: { data: { type: "metric", attributes: { name: VISIT_METRIC } } },
        profile: { data: { type: "profile", id: s.profileId, attributes: {} } },
      } } } });
      sent++;
    } catch (e) {
      lastError = (e as Error).message;
      if (/Klaviyo 40[13]/.test(lastError)) throw e; // sign-in or permission problem: stop, retry next run
      failed++; // a profile Klaviyo merged or deleted: don't try this visit forever
    }
    await prisma.webSession.update({ where: { id: s.id }, data: { klaviyoAt: new Date() } });
  }
  return { sent, failed, lastError };
}

/** The whole step, run by the live sync every 15 minutes. */
export async function klaviyoVisits() {
  const wait = await klaviyoVisitsReady();
  if (wait) { await mark(true, 0, wait); return { skipped: wait }; }
  try {
    const cfg = (await trackingConfig()).klaviyo;
    const profiles = await syncKlaviyoProfiles(90_000);
    const clicks = cfg.recognizeClicks ? await resolveKlaviyoClicks() : { clicks: 0, linked: 0 };
    const visits = cfg.sendVisits ? await sendVisits() : { sent: 0, failed: 0, lastError: null };
    await mark(true, visits.sent, `profiles ${profiles.profiles}${profiles.done ? "" : " (more to load)"}, email clicks linked ${clicks.linked}, visits sent ${visits.sent}${visits.failed ? `, ${visits.failed} refused (${visits.lastError?.slice(0, 120)})` : ""}`);
    return { profiles, clicks, visits };
  } catch (e) {
    await mark(false, 0, (e as Error).message.slice(0, 400));
    throw e;
  }
}
