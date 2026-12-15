// Visits worth a closer look. Nothing is analyzed automatically: these simple rules pick the
// recorded visits where something probably went wrong, and a person decides which ones to run
// the visit breakdown on. Each rule is one SQL condition on a WebSession row aliased s.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";

export type FlagKey = "checkout_error" | "left_checkout" | "broke_after_click" | "past_customer" | "rage" | "left_cart" | "search_nothing" | "long_no_cart";
type FlagDef = { key: FlagKey; label: string; why: string; score: number; sql: Prisma.Sql };

const NO_ORDER = Prisma.sql`s."maxStep" < 10 AND s."orderId" IS NULL`;

/** Most telling first. score orders the "Worth analyzing" list. */
export const FLAGS: FlagDef[] = [
  { key: "checkout_error", label: "Checkout showed an error", why: "Shopify's checkout showed a message such as a declined card or an address problem.", score: 5,
    sql: Prisma.sql`EXISTS (SELECT 1 FROM "Event" x WHERE x."sessionId" = s.id AND x.type = 'js_error' AND x.props->>'src' = 'checkout_alert')` },
  { key: "left_checkout", label: "Left at checkout", why: "Started checkout and did not finish.", score: 4,
    sql: Prisma.sql`s."maxStep" >= 6 AND ${NO_ORDER}` },
  { key: "broke_after_click", label: "Page error after a click", why: "Something on the page broke right after they clicked, and they did not buy.", score: 4,
    sql: Prisma.sql`${NO_ORDER} AND EXISTS (SELECT 1 FROM "Event" x WHERE x."sessionId" = s.id AND x.type = 'js_error' AND x.props ? 'afterClick')` },
  { key: "past_customer", label: "Past customer, no order", why: "Someone who has ordered before came back, stayed a while and left without buying.", score: 3,
    sql: Prisma.sql`${NO_ORDER} AND s."engagedMs" >= 20000 AND EXISTS (
      SELECT 1 FROM "Visitor" v JOIN "Person" p ON p.id = v."personId" JOIN "Customer" c ON c.id = p."customerId"
       WHERE v.id = s."visitorId" AND c."firstOrderAt" < s."startedAt")` },
  { key: "rage", label: "Clicked over and over", why: "Clicked the same spot many times in a row (often a button that didn't respond) and did not buy.", score: 3,
    sql: Prisma.sql`s."rageClicks" > 0 AND ${NO_ORDER}` },
  { key: "left_cart", label: "Left with a cart", why: "Added to cart, stayed at least 30 seconds, and left before checkout.", score: 2,
    sql: Prisma.sql`s."maxStep" >= 4 AND s."maxStep" < 6 AND s."engagedMs" >= 30000 AND ${NO_ORDER}` },
  { key: "search_nothing", label: "Search found nothing", why: "Searched the store and got no results.", score: 2,
    sql: Prisma.sql`EXISTS (SELECT 1 FROM "Event" x WHERE x."sessionId" = s.id AND x.type = 'search_submitted' AND x.props->>'results' = '0')` },
  { key: "long_no_cart", label: "Browsed 3+ min, no cart", why: "Spent over three minutes looking around and never added anything to the cart.", score: 1,
    sql: Prisma.sql`s."engagedMs" >= 180000 AND s."maxStep" < 4 AND ${NO_ORDER}` },
];
export const FLAG_BY_KEY = Object.fromEntries(FLAGS.map((f) => [f.key, f])) as Record<FlagKey, FlagDef>;

/** Rows the list can suggest: recorded (r = Replay), at least one rule true, not analyzed yet. */
export const SUGGESTED_SQL = Prisma.sql`r."sessionId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "SessionAnalysis" a WHERE a."sessionId" = s.id AND a.status = 'done')
  AND (${Prisma.join(FLAGS.map((f) => Prisma.sql`(${f.sql})`), " OR ")})`;
/** Sum of the scores of the rules that are true, for sorting. */
export const FLAG_SCORE_SQL = Prisma.sql`(${Prisma.join(FLAGS.map((f) => Prisma.sql`CASE WHEN ${f.sql} THEN ${f.score} ELSE 0 END`), " + ")})`;
export const ANALYZED_SQL = Prisma.sql`EXISTS (SELECT 1 FROM "SessionAnalysis" a WHERE a."sessionId" = s.id AND a.status = 'done')`;

export type SessionMarks = { flags: FlagKey[]; analyzed: boolean };

/** Which rules each visit meets, and whether it has a finished breakdown. One query for a page of rows. */
export async function sessionMarks(ids: string[]): Promise<Map<string, SessionMarks>> {
  const out = new Map<string, SessionMarks>();
  if (!ids.length) return out;
  const cols = FLAGS.map((f, i) => Prisma.sql`(${f.sql}) ${Prisma.raw(`f${i}`)}`);
  try {
    const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT s.id, ${ANALYZED_SQL} analyzed, ${Prisma.join(cols, ", ")} FROM "WebSession" s WHERE s.id IN (${Prisma.join(ids)})`;
    for (const r of rows) out.set(String(r.id), { analyzed: Boolean(r.analyzed), flags: FLAGS.filter((_, i) => r[`f${i}`] === true).map((f) => f.key) });
  } catch (e) {
    console.error("session marks", e); // the list still works without them
  }
  return out;
}

/** Reasons the row already shows in its own chips (outcome, rage count). */
const SHOWN_ON_ROW = new Set<FlagKey>(["left_checkout", "left_cart", "rage"]);
/** The short reason on a suggested row: the strongest rule the row doesn't already show. */
export function flagLine(flags: FlagKey[]): string {
  const extra = flags.find((k) => !SHOWN_ON_ROW.has(k));
  return extra ? FLAG_BY_KEY[extra].label : "";
}
