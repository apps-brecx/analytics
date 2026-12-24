// How the store's own emails do, read from Shopify every hour:
//  - Shopify Email's sends, opens, clicks and unsubscribes by day (marketing_engagements). Kept in EmailStatDaily beside
//    Klaviyo's rows, one row a day (source "shopify", kind "total"), so every page adds the two senders up the same way.
//    Shopify claims no sales for them, so platRevenue and platOrders stay 0.
//  - How many people are signed up for emails and texts today, and how many of those joined on each day (Setting
//    "email_list"). Someone who joined and has since left is not counted on their day, so past days keep being read again,
//    a few each run: Shopify charges every day asked for against the allowance all our syncs share.
import { prisma } from "../db";
import { addDayKey, eachDay, todayKey } from "../tz";
import { shopifyGql } from "./shopify";
import { readFrom } from "./shopify-spend";

export const SHOPIFY_EMAIL = { source: "shopify", kind: "total", externalId: "shopify_email", name: "Shopify Email, all emails", channel: "email" } as const;
const METRICS = { recipients: "engagements_sends", opens: "engagements_unique_views", clicks: "engagements_unique_clicks", unsubscribes: "engagements_unsubscribes" } as const;
type Metric = keyof typeof METRICS;
const KEYS = Object.keys(METRICS) as Metric[];
type Rows = Record<string, string | null>[];
export type EmailDay = { day: string } & Record<Metric, number>;

const THROUGH = "shopify_email_through"; // last day read without a problem
export const EMAIL_LIST = "email_list";
/** `joined`: people who joined, by day. `read`: when each day was last read, in minutes since 1970. */
export type EmailList = { at: string; email: number; sms: number; joined: Record<string, number>; read: Record<string, number> };
/** Shopify refuses a query over 1,000 points, and each day's count is 112. */
const LIST_DAYS = 400, PER_CALL = 8, FIRST_RUNS = 96, EACH_RUN = 40;

async function report(unit: "day" | "month", from: string, to: string): Promise<Rows> {
  const d = await shopifyGql<{ shopifyqlQuery: { parseErrors: string[]; tableData: { rows: Rows } | null } }>(
    `query($q:String!){ shopifyqlQuery(query: $q) { parseErrors tableData { rows } } }`,
    { q: `FROM marketing_engagements SHOW ${Object.values(METRICS).join(", ")} WHERE marketing_channel = 'shopify_email' TIMESERIES ${unit} SINCE ${from} UNTIL ${to} ORDER BY ${unit}` });
  if (d.shopifyqlQuery.parseErrors?.length) throw new Error(`ShopifyQL: ${d.shopifyqlQuery.parseErrors.join("; ")}`);
  return d.shopifyqlQuery.tableData?.rows ?? [];
}

/** One entry per day with any activity. Shopify answers with every day asked for, so a missing one is an incomplete answer and throws. */
export function emailDays(rows: Rows, from: string, to: string): EmailDay[] {
  const got = new Map(rows.map((r) => [String(r.day ?? "").slice(0, 10), r]));
  return eachDay(from, to).flatMap((day) => {
    const r = got.get(day);
    if (!r) throw new Error(`Shopify's email report has no row for ${day}`);
    const x = Object.fromEntries(KEYS.map((k) => [k, Math.round(Number(r[METRICS[k]] ?? 0))])) as Record<Metric, number>;
    if (KEYS.some((k) => !Number.isFinite(x[k]))) throw new Error(`Shopify's email report has no number for ${day}`);
    return KEYS.some((k) => x[k]) ? [{ day, ...x }] : [];
  });
}

/** Reads these days and puts them in place of what is stored. */
export async function rereadShopifyEmail(from: string, to: string) {
  const days = emailDays(await report("day", from, to), from, to);
  await prisma.$transaction([
    prisma.emailStatDaily.deleteMany({ where: { source: SHOPIFY_EMAIL.source, date: { gte: new Date(from), lte: new Date(to) } } }),
    prisma.emailStatDaily.createMany({ data: days.map(({ day, ...x }) => ({ ...SHOPIFY_EMAIL, ...x, date: new Date(day), platRevenue: 0, platOrders: 0 })) }),
  ]);
  return { from, days: days.length, sends: days.reduce((a, d) => a + d.recipients, 0) };
}

const members = (alias: string, q: string) => `${alias}: customerSegmentMembers(first: 1, query: "${q}") { totalCount }`;
const count = (fields: string[]) => shopifyGql<Record<string, { totalCount: number }>>(`query { ${fields.join(" ")} }`);

/** Days whose joiners are read in this run: today and yesterday, then days never read (newest first), then those read longest ago. */
export function listDays(prev: Pick<EmailList, "read"> | null, today: string): string[] {
  const read = prev?.read ?? {}, days = eachDay(addDayKey(today, -(LIST_DAYS - 1)), today).reverse();
  const rest = days.slice(2).sort((a, b) => (read[a] ?? 0) - (read[b] ?? 0)); // a stable sort: ties stay newest first
  return [...days.slice(0, 2), ...rest].slice(0, rest.some((d) => !read[d]) ? FIRST_RUNS : EACH_RUN);
}

async function readList(today: string): Promise<EmailList> {
  const prev = ((await prisma.setting.findUnique({ where: { key: EMAIL_LIST } }))?.value ?? null) as EmailList | null;
  const now = await count([members("email", "email_subscription_status = 'SUBSCRIBED'"), members("sms", "sms_subscription_status = 'SUBSCRIBED'")]);
  const oldest = addDayKey(today, -(LIST_DAYS - 1)), kept = (x?: Record<string, number>) => Object.fromEntries(Object.entries(x ?? {}).filter(([d]) => d >= oldest));
  const joined = kept(prev?.joined), read = kept(prev?.read), days = listDays(prev, today);
  for (let i = 0; i < days.length; i += PER_CALL) {
    const part = days.slice(i, i + PER_CALL);
    const d = await count(part.map((x) => members(`d${x.replace(/-/g, "")}`, `email_subscription_status = 'SUBSCRIBED' AND customer_added_date >= ${x} AND customer_added_date <= ${x}`)));
    for (const x of part) { joined[x] = Number(d[`d${x.replace(/-/g, "")}`].totalCount); read[x] = Math.floor(Date.now() / 60_000); }
  }
  return { at: new Date().toISOString(), email: Number(now.email.totalCount), sms: Number(now.sms.totalCount), joined, read };
}

/** The hourly run. One half failing doesn't stop the other, but the run counts as failed so the checks report it. */
export async function syncShopifyEmail() {
  const today = todayKey(), out: Record<string, unknown> = {}, failed: string[] = [];
  try {
    const through = (await prisma.setting.findUnique({ where: { key: THROUGH } }))?.value as string | undefined;
    out.emails = await rereadShopifyEmail(readFrom(through, today), today);
    await prisma.setting.upsert({ where: { key: THROUGH }, create: { key: THROUGH, value: today }, update: { value: today } });
  } catch (e) { failed.push(`Shopify Email: ${(e as Error).message}`); }
  try {
    const list = await readList(today);
    await prisma.setting.upsert({ where: { key: EMAIL_LIST }, create: { key: EMAIL_LIST, value: list }, update: { value: list } });
    out.list = { email: list.email, sms: list.sms, days: Object.keys(list.joined).length };
  } catch (e) { failed.push(`Email list: ${(e as Error).message}`); }
  if (failed.length) throw new Error(failed.join(" | "));
  return out;
}

/** Stored sends, opens, clicks and unsubscribes against Shopify's own monthly totals. */
export async function shopifyEmailMonths(from: string, to: string) {
  const [theirs, ours] = await Promise.all([
    report("month", from, to),
    prisma.emailStatDaily.findMany({ where: { source: SHOPIFY_EMAIL.source, date: { gte: new Date(from), lte: new Date(to) } } }),
  ]);
  if (!theirs.length) throw new Error("Shopify's email report came back empty");
  return theirs.flatMap((r) => {
    const month = String(r.month).slice(0, 7), mine = ours.filter((o) => o.date.toISOString().startsWith(month));
    return KEYS.map((k) => ({ month, metric: k, theirs: Number(r[METRICS[k]] ?? 0), ours: mine.reduce((a, o) => a + o[k], 0) }));
  });
}
