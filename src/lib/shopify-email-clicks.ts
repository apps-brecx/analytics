// Who clicked a Shopify email. Shopify's email links don't say whose they are, but Shopify knows which customer clicked
// which email and at what second. So for a visit that came from an email we ask who clicked that email in the
// moments before it. One customer and one visit: that is them. Several at once (right after a big send): left alone.
//
// It proves itself first: the same question is asked for visits whose shopper we already know, and nobody is named
// until at least 20 of those were checked and 95% were right (WebSession.emailClick: right | other). The click of the same
// person's second account is right (lib/same-shopper.ts). "wrong" is from before that was looked at, and is asked once more.
// Even then the name is a likely one, kept out of ad audiences, and of Klaviyo until 50 checks (lib/match-gate.ts).
// ShopifyQL allows few questions a minute, so each run asks only a handful, newest visits first.
import { Prisma } from "@prisma/client";
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { prisma } from "./db";
import { customerEmails } from "./customer-emails";
import { shopifyGql, SlowDown } from "./integrations/shopify";
import { CLICK, EUROPE, nameByClick } from "./signal-match";
import { accountsOf, anySame, readAccounts } from "./same-shopper";
import { trackingConfig } from "./tracking-config";
import { STORE_TZ } from "./tz";

const PER_RUN = 3, NEED = 20, MIN_RIGHT = 0.95, DAYS = 14;
/** The click comes this long before our first message: first a wide look, then a narrow one when several fit. */
const LOOKS = [60, 15];

const NO_EMAIL = "#";
/** `customer`: the hash of their email. */
export type Click = { visitorId: string; customer: string | null; at: number };
/** The one customer this visit must be, or why not. `others`: other visits from the same email, at any time. */
export function whoClicked(customers: string[], me: Click, others: Click[], look: number): { customer: string } | "none" | "several" {
  // another visit could own a click in our window when its own window overlaps ours
  const near = others.filter((o) => o.visitorId !== me.visitorId && Math.abs(o.at - me.at) <= look * 1000 + 1000);
  const taken = new Set(near.map((o) => o.customer).filter(Boolean));
  const left = [...new Set(customers)].filter((c) => !taken.has(c));
  if (!left.length) return "none";
  return left.length === 1 && !near.some((o) => !o.customer) ? { customer: left[0] } : "several";
}
export const proven = (c: { right: number; wrong: number }) => c.right + c.wrong >= NEED && c.right / (c.right + c.wrong) >= MIN_RIGHT;

const local = (ms: number) => format(new TZDate(ms, STORE_TZ), "yyyy-MM-dd'T'HH:mm:ss");
async function clickers(activity: string, from: number, to: number): Promise<string[]> {
  const q = `FROM customers SHOW customer_id WHERE shopify_email.clicked MATCHES (activity_id = ${activity}, date BETWEEN ${local(from)} AND ${local(to)}) LIMIT 100`;
  const d = await shopifyGql<{ shopifyqlQuery: { parseErrors: string[]; tableData: { rows: Record<string, string>[] } | null } }>(
    `query($q:String!){ shopifyqlQuery(query: $q) { parseErrors tableData { rows } } }`, { q }, { patient: false }); // the hourly checks need the same allowance
  if (d.shopifyqlQuery.parseErrors?.length) throw new Error(`ShopifyQL: ${d.shopifyqlQuery.parseErrors.join("; ")}`);
  return (d.shopifyqlQuery.tableData?.rows ?? []).map((r) => String(r.customer_id));
}

export async function emailClickCounts() {
  const rows = await prisma.webSession.groupBy({ by: ["emailClick"], where: { emailClick: { not: null }, startedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, _count: true });
  const of = (k: string) => rows.find((r) => r.emailClick === k)?._count ?? 0;
  // a named shopper who later gave an email counts too
  const later = await prisma.visitor.groupBy({ by: ["matchState"], where: { matchVia: "email", matchState: { in: ["confirmed", "wrong"] } }, _count: true });
  const said = (k: string) => later.find((r) => r.matchState === k)?._count ?? 0;
  const c = { right: of("right") + said("confirmed"), wrong: of("wrong") + of("other") + said("wrong"), named: of("named"), none: of("none"), several: of("several") };
  return { ...c, proven: proven(c) };
}

/** Shopify often answers only the first question of a run, so what goes first matters. Until proven: only visits we know.
 *  Then new ones first, but every other run starts with a known visit until 50 were checked (what Klaviyo waits for,
 *  lib/match-gate.ts), and every fifth run after that, so the accuracy stays measured. */
export function pickVisits<T>(unknown: T[], known: T[], c: { right: number; wrong: number }, run: number): T[] {
  if (!proven(c)) return known.slice(0, PER_RUN);
  const checkFirst = run % (c.right + c.wrong < 50 ? 2 : 5) === 0;
  return (checkFirst ? [...known.slice(0, 1), ...unknown] : [...unknown.slice(0, PER_RUN - 1), ...known]).slice(0, PER_RUN);
}
let runs = 0;
/** Visits where several fitted the wide look and Shopify's limit came before the narrow one: that goes first next time. */
const narrowNext = new Set<string>();

type Row = { id: string; visitorId: string; at: Date; act: string; customer: string | null; status: string | null; again: boolean; ok: boolean; isNew: boolean };
/** Likely matches that a different email later proved wrong: right after all when both emails are one person's. */
const looked = new Set<string>();
async function recheckWrong(read: typeof readAccounts) {
  const rows = await prisma.visitor.findMany({ where: { matchState: "wrong", saidEmail: { not: null }, matchOf: { not: null }, matchedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, select: { id: true, matchOf: true, saidEmail: true } });
  for (const v of rows.filter((x) => !looked.has(x.id)).slice(0, 5)) {
    const other = v.matchOf!.startsWith(CLICK) ? v.matchOf!.slice(CLICK.length) : (await prisma.visitor.findUnique({ where: { id: v.matchOf! }, select: { saidEmail: true } }))?.saidEmail;
    if (other && (await anySame(await accountsOf(other), await accountsOf(v.saidEmail!), read))) await prisma.visitor.update({ where: { id: v.id }, data: { matchState: "confirmed" } });
    looked.add(v.id);
  }
}

export async function nameEmailClicks(ask = clickers, emailsOf = customerEmails, read = readAccounts) {
  if (!(await trackingConfig()).signalMatch) return { skipped: "matching is off" };
  try { await recheckWrong(read); } catch (e) { if (!(e instanceof SlowDown)) throw e; }
  // our clock (receivedAt), not the shopper's; a visit sent late says nothing about the second of the click
  // (type || '' keeps Postgres off the index of every session_start: it starts from the email visits instead)
  const all = await prisma.$queryRaw<Row[]>`
    SELECT s.id, s."visitorId", e."receivedAt" at, substring(e.url from 'se_activity_id=([0-9]{6,20})') act, v."saidEmail" "customer", s."emailClick" status,
           (row_number() OVER (PARTITION BY COALESCE(substring(e.url from 'syclid=([^&#]+)'), s.id) ORDER BY e.ts)) > 1 again,
           (NOT s."isBot" AND s.marketing IS NOT FALSE AND v.internal IS NULL AND s.country IS NOT NULL AND s.country NOT IN (${Prisma.join([...EUROPE])}) AND abs(extract(epoch FROM e."receivedAt" - e.ts)) < 120) ok,
           (v."saidEmail" IS NULL AND v."personId" IS NULL) "isNew"
      FROM "WebSession" s JOIN "Event" e ON e."sessionId" = s.id AND e.type || '' = 'session_start' AND e.url LIKE '%se_activity_id=%'
      JOIN "Visitor" v ON v.id = s."visitorId"
     WHERE s.channel = 'email' AND s."startedAt" >= ${new Date(Date.now() - DAYS * 86_400_000)}
     ORDER BY e."receivedAt" DESC`;
  const counts = await emailClickCounts();
  // Shopify needs a few minutes to list a click; an opened-again link is not a new click.
  const open = all.filter((r) => r.ok && r.act && (!r.status || (r.status === "wrong" && r.customer)) && !r.again && r.at.getTime() < Date.now() - 10 * 60_000);
  const known = open.filter((r) => r.customer).sort((a, b) => Number(!!b.status) - Number(!!a.status)), unknown = open.filter((r) => r.isNew);
  const todo = pickVisits(unknown, known, counts, runs++);
  const done = { named: 0, checked: 0, several: 0, none: 0 };
  let asked = 0;
  for (const r of todo) {
    if (asked >= PER_RUN) break;
    const others = all.filter((o) => o.act === r.act && o.id !== r.id).map((o): Click => ({ visitorId: o.visitorId, customer: o.customer, at: o.at.getTime() }));
    const me: Click = { visitorId: r.visitorId, customer: null, at: r.at.getTime() };
    let who: ReturnType<typeof whoClicked> = "none", same = false;
    let clicked: { id: string; hash: string }[] = [];
    try {
      for (const look of narrowNext.has(r.id) ? LOOKS.slice(1) : LOOKS) {
        asked++;
        const ids = await ask(r.act, me.at - look * 1000, me.at + 1000), emails = await emailsOf(ids);
        // a customer without an email still counts as one more who could have clicked
        clicked = ids.map((id) => ({ id, hash: emails.get(id) ?? NO_EMAIL + id }));
        who = whoClicked(clicked.map((c) => c.hash), me, others, look);
        if (who !== "several") break;
        narrowNext.add(r.id);
      }
      if (typeof who !== "string" && r.customer) {
        const theirs = who.customer;
        same = theirs === r.customer || (await anySame(clicked.filter((c) => c.hash === theirs).map((c) => c.id), await accountsOf(r.customer), read));
      }
    } catch (e) {
      if (e instanceof SlowDown) return { ...done, asked, waiting: "Shopify's limit; goes on next run" };
      throw e;
    }
    narrowNext.delete(r.id);
    let status: string = typeof who === "string" ? who : r.customer ? (same ? "right" : "other") : "named";
    if (r.status === "wrong" && typeof who === "string") status = "other"; // asked again without an answer: it stays wrong
    if (typeof who !== "string" && !r.customer) {
      if (!who.customer.startsWith(NO_EMAIL) && (await nameByClick(r.visitorId, who.customer))) done.named++; else status = "none";
    } else if (typeof who === "string") done[who]++; else done.checked++;
    await prisma.webSession.update({ where: { id: r.id }, data: { emailClick: status } });
  }
  return { ...done, left: unknown.length };
}
