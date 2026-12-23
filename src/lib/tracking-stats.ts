// Numbers for the Tracking page: what our own collection received, and how many shoppers we recognize.
// Every query is limited to a recent window so the page stays quick on the busy tables.
import { prisma } from "./db";
import { matchCounts } from "./signal-match";
import { matchGate } from "./match-gate";
import { emailClickCounts } from "./shopify-email-clicks";

const CHECKOUT_TYPES = ["checkout_started", "checkout_contact_info_submitted", "checkout_address_info_submitted", "checkout_shipping_info_submitted", "payment_info_submitted", "checkout_completed"];

export const SIGNALS: Record<string, { label: string; from: string }> = {
  email: { label: "Email (typed on the site or at checkout, or on an order)", from: "Our site script, our checkout code; orders only with the Shopify orders switch" },
  phone: { label: "Phone number at checkout", from: "Our checkout code; Shopify checkouts switch" },
  customer: { label: "Signed-in customer account", from: "Our site script" },
  kx: { label: "Clicked a Klaviyo email", from: "Our site script (the link they followed)" },
  client: { label: "Shopify's browser id", from: "Shopify, only with its switch on" },
};

export async function trackingStats() {
  const day = new Date(Date.now() - 86_400_000), month = new Date(Date.now() - 30 * 86_400_000);
  const [[ev], [vis], keys, [klav]] = await Promise.all([
    prisma.$queryRaw<{ site: number; checkout: number; last: Date | null }[]>`
      SELECT COUNT(*) FILTER (WHERE type <> ALL(${CHECKOUT_TYPES}))::int site, COUNT(*) FILTER (WHERE type = ANY(${CHECKOUT_TYPES}))::int checkout, MAX(ts) last
        FROM "Event" WHERE ts >= ${day}`,
    prisma.$queryRaw<{ visitors: number; sessions: number; known: number; joined: number; iphone: number }[]>`
      WITH v AS (
        SELECT s."visitorId" id, bool_or(s.os = 'iOS' OR s.browser = 'Safari') apple FROM "WebSession" s
         WHERE s."startedAt" >= ${month} AND NOT s."isBot" GROUP BY 1),
      vp AS (SELECT v.id, v.apple, x."personId", p."emailHash" FROM v JOIN "Visitor" x ON x.id = v.id LEFT JOIN "Person" p ON p.id = x."personId")
      SELECT COUNT(*)::int visitors,
             (SELECT COUNT(*)::int FROM "WebSession" WHERE "startedAt" >= ${month} AND NOT "isBot") sessions,
             COUNT(*) FILTER (WHERE "emailHash" IS NOT NULL)::int known,
             COUNT(*) FILTER (WHERE "personId" IN (SELECT "personId" FROM "Visitor" WHERE "personId" IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1))::int joined,
             COUNT(*) FILTER (WHERE apple)::int iphone
        FROM vp`,
    prisma.$queryRaw<{ kind: string; keys: number; people: number; last: Date | null }[]>`
      SELECT kind, COUNT(*)::int keys, COUNT(DISTINCT "personId")::int people, MAX("lastSeen") last FROM "IdentityKey" GROUP BY kind`,
    prisma.$queryRaw<{ sent: number; profiles: number }[]>`
      SELECT (SELECT COUNT(*)::int FROM "WebSession" WHERE "klaviyoAt" IS NOT NULL AND "startedAt" >= ${month}) sent, (SELECT COUNT(*)::int FROM "KlaviyoProfile") profiles`,
  ]);
  const [legacyEmail, match, app, emailClicks, gate, [net]] = await Promise.all([
    prisma.person.count({ where: { emailHash: { not: null } } }), matchCounts("cleared"), matchCounts("app"), emailClickCounts(), matchGate(),
    prisma.$queryRaw<{ connections: number; browsers: number; last: Date | null }[]>`SELECT COUNT(DISTINCT "netKey")::int connections, COUNT(DISTINCT "visitorId")::int browsers, MAX("lastSeen") last FROM "VisitorNet"`,
  ]);
  return { events: ev, visitors: vis, keys, klaviyo: klav, people: legacyEmail, match: { ...match, ...net }, app, emailClicks, gate };
}
