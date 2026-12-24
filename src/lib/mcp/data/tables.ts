// The records behind the numbers: one tool per database table an AI app may read. The list is spelled out, so a new
// table stays closed until someone decides about it (mcp.test.ts fails until it is in one of the two lists).
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { TABLE_NOTES } from "../../chat/prompt";
import { BLOCKED_COLUMNS, SQL_TIMEOUT_MS, sqlErrorMessage } from "../../chat/sql";
import { timedQuery } from "../../timed";
import { utcBounds } from "../../tz";
import { dates, rangeOf, tool, type DataTool } from "./kit";

/** Table: the column its dates are read from ("" = it has none), and what it is when TABLE_NOTES doesn't say. */
export const TABLES: Record<string, [date: string, about?: string]> = {
  Order: ["processedAt"], OrderLine: [""], SaleEntry: ["happenedAt"], Refund: ["createdAt"], Customer: ["firstOrderAt"], Product: [""], Variant: [""], UnitCost: ["effectiveFrom"], ShippingLabel: ["shippedAt"], ExpenseRule: ["startDate"], ManualSpend: ["date"],
  SaleLine: ["happenedAt", "One product line of Shopify's sales ledger; a return is its own row on the refund day, with a negative quantity."],
  PayoutTxn: ["at", "Shopify Payments payout ledger lines per order: charges, refunds and the fee Shopify kept."],
  AffiliateAction: ["eventDate", "Affiliate conversions from Impact: partner, sale amount, commission and state."],
  ShippingInvoice: ["invoiceDate", "Carrier invoices: totals, refunds, what matched our labels, by sales channel."],
  ShippingAdjustment: ["", "Each order's share of its month's carrier invoice difference, added to shipping cost."],
  ShopifyCheckout: ["createdAt", "Shopify checkouts that were started: total, items, codes, and when they were completed, if they were."],
  StoreTemplate: ["", "Which store layout each product or collection page uses."],
  AdAccount: [""], AdEntity: ["createdTime"], AdStatDaily: ["date"], EmailStatDaily: ["date"],
  AdSpendHourly: ["date", "Ad spend by hour of the store's day, per ad account."],
  AdAudience: ["syncedAt", "Customer audiences kept at Meta and Google: size, last update, error."],
  AdConversionSent: ["sentAt", "Purchases sent to an ad platform from our server, and whether it took them."],
  GoogleAdClick: ["date", "Google ad clicks: campaign, ad group, ad, keyword, match type, device, network."],
  GoogleSearchTerm: ["date", "Google Ads search terms by day: search, campaign, clicks, impressions."],
  GaAdQuery: ["at", "Searches behind Google Ads visits, from Google Analytics."],
  GscSearch: ["date", "Google Search Console: unpaid searches per page, day and device. An empty query is the page's total."],
  WebSession: ["startedAt"], Visitor: ["lastSeen"], Person: ["createdAt"], Event: ["ts"], Touchpoint: ["ts"], Replay: ["startedAt"], SessionAnalysis: ["createdAt"], AttributionCredit: [""], SurveyResponse: ["createdAt"],
  SessionNote: ["createdAt", "Notes people on the team wrote on recorded visits."],
  VisitGroupAnalysis: ["createdAt", "Written breakdowns of several visits analyzed together."],
  VisitSearch: ["updatedAt", "The Google search worked out for a visit: likely terms, keyword, how it was found."],
  Anomaly: ["detectedAt"], Insight: ["createdAt"], SyncStatus: ["ranAt"], SalesChannel: ["firstSeen"], ChannelSet: ["createdAt"],
  CustomerPrivacy: ["checkedAt", "Customers who opted out of data sharing."],
};
/** Never readable here: sign-ins, keys and settings, raw recordings, contact fingerprints, and what belongs to one person (reports and lists have tools that check whose they are). */
export const CLOSED = ["Setting", "TeamMember", "AiApp", "Connection", "ReplayChunk", "IdentityKey", "VisitorNet", "KlaviyoProfile", "AdAudienceMember", "SearchDoc", "SavedList", "SavedListItem", "SavedCard", "Report", "ReportMark", "ReportVersion", "ReportSchedule", "ReportAlert"];

const HIDDEN = new Set([...BLOCKED_COLUMNS, "clickId", "gclid", "userAgent", "deviceKey", "phoneKey", "saidEmail", "matchOf", "requestedBy"]);
const DAY_ONLY = new Set(["UnitCost.effectiveFrom", "ExpenseRule.startDate", "ExpenseRule.endDate", "ManualSpend.date", "AdStatDaily.date", "AdSpendHourly.date", "EmailStatDaily.date", "ShippingInvoice.invoiceDate", "ShippingInvoice.periodFrom", "ShippingInvoice.periodTo"]);
const NUMERIC = ["Int", "BigInt", "Float", "Decimal"];

const OPS = ["=", "!=", ">", ">=", "<", "<=", "contains", "in", "empty", "not_empty"] as const;
const one = z.union([z.string(), z.number(), z.boolean()]);
const where = z.array(z.object({ column: z.string(), op: z.enum(OPS), value: z.union([one, z.array(one).max(200)]).optional() })).max(10).optional().describe("All must hold");

type Col = { name: string; type: string; list: boolean };
const col = (c: Col) => Prisma.raw(`"${c.name}"`); // only ever a name from the schema

function condition(c: Col, op: (typeof OPS)[number], value: unknown): Prisma.Sql {
  const x = col(c);
  if (op === "empty") return c.list ? Prisma.sql`cardinality(${x}) = 0` : Prisma.sql`${x} IS NULL`;
  if (op === "not_empty") return c.list ? Prisma.sql`cardinality(${x}) > 0` : Prisma.sql`${x} IS NOT NULL`;
  const values = Array.isArray(value) ? value : [value];
  if (!values.length || values[0] === undefined) throw new Error(`"${op}" on ${c.name} needs a value.`);
  if (op === "contains") return Prisma.sql`${x}::text ILIKE ${`%${String(values[0]).replace(/[\\%_]/g, (k) => `\\${k}`)}%`}`;
  if (c.list) { // "=" and "in" on a list column: the list holds it
    const holds = Prisma.sql`${x}::text[] && ARRAY[${Prisma.join(values.map(String))}]::text[]`;
    if (op === "=" || op === "in") return holds;
    if (op === "!=") return Prisma.sql`NOT (${holds})`;
    throw new Error(`${c.name} is a list: use =, !=, contains, empty or not_empty.`);
  }
  if (c.type === "Json") throw new Error(`${c.name} is JSON: use contains, empty or not_empty.`);
  const cast = (v: unknown): Prisma.Sql => {
    if (NUMERIC.includes(c.type)) { const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${c.name} is a number.`); return Prisma.sql`${String(v)}::numeric`; }
    if (c.type === "Boolean") return Prisma.sql`${String(v) === "true"}::boolean`;
    if (c.type === "DateTime") { if (Number.isNaN(Date.parse(String(v)))) throw new Error(`${c.name} is a date.`); return Prisma.sql`${new Date(String(v)).toISOString()}::timestamptz AT TIME ZONE 'UTC'`; }
    return Prisma.sql`${String(v)}`;
  };
  if (op === "in") return Prisma.sql`${x} IN (${Prisma.join(values.map(cast))})`;
  return op === "!=" ? Prisma.sql`${x} IS DISTINCT FROM ${cast(values[0])}` : Prisma.sql`${x} ${Prisma.raw(op)} ${cast(values[0])}`;
}

/** What shoppers typed into a box stays out, wherever it sits in an event. */
const withoutTyped = (v: unknown): unknown => Array.isArray(v) ? v.map(withoutTyped)
  : v && typeof v === "object" && !(v instanceof Date) && !Prisma.Decimal.isDecimal(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "value").map(([k, x]) => [k, withoutTyped(x)])) : v;

function tableTool(name: string): DataTool {
  const [date, note] = TABLES[name];
  const cols: Col[] = Prisma.dmmf.datamodel.models.find((m) => m.name === name)!.fields.filter((f) => f.kind !== "object" && !HIDDEN.has(f.name)).map((f) => ({ name: f.name, type: f.type, list: f.isList }));
  const find = (n: string) => { const c = cols.find((x) => x.name === n); if (!c) throw new Error(`${name} has no column "${n}". Columns: ${cols.map((x) => x.name).join(", ")}.`); return c; };
  return tool(`table_${name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()}`, `Records: ${name}`, `Rows of the ${name} table, or counts and sums per group. ${note ?? TABLE_NOTES[name] ?? ""} Columns: ${cols.map((c) => c.name).join(", ")}.`, {
    ...(date ? { from: dates.from.optional().describe(`By ${date}, YYYY-MM-DD`), to: dates.to.optional() } : {}),
    where, columns: z.array(z.string()).min(1).optional().describe("Default: all"),
    group_by: z.string().optional().describe("Instead of rows: row count and sums of the number columns for each value of this column"),
    order_by: z.string().optional(), ascending: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional().describe("Default 50"), offset: z.number().int().min(0).max(100_000).optional(),
  }, async (input) => {
    const i = input as typeof input & { from?: string; to?: string };
    const conds = (i.where ?? []).map((w) => condition(find(w.column), w.op, w.value));
    if (date && (i.from || i.to)) {
      const r = rangeOf({ from: i.from ?? i.to!, to: i.to ?? i.from! }), c = find(date), x = col(c);
      if (c.type === "String") conds.push(Prisma.sql`${x} BETWEEN ${r.from} AND ${r.to}`);
      else if (DAY_ONLY.has(`${name}.${date}`)) conds.push(Prisma.sql`${x} BETWEEN ${r.from}::date AND ${r.to}::date`);
      else { const b = utcBounds(r); conds.push(Prisma.sql`${x} >= ${b.gte} AND ${x} < ${b.lt}`); }
    }
    const filter = conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, " AND ")}` : Prisma.empty;
    const max = i.limit ?? 50, page = Prisma.sql`LIMIT ${max + 1} OFFSET ${i.offset ?? 0}`, way = Prisma.raw(i.ascending ? "ASC" : "DESC");
    const from = Prisma.raw(`"${name}"`);
    let sql: Prisma.Sql;
    if (i.group_by) {
      const g = find(i.group_by), sums = cols.filter((c) => NUMERIC.includes(c.type) && !c.list && c.name !== g.name && c.name !== "id");
      sql = Prisma.sql`SELECT ${col(g)} AS "group", COUNT(*)::int AS "rowCount"${sums.length ? Prisma.sql`, ${Prisma.join(sums.map((c) => Prisma.sql`SUM(${col(c)})::float8 AS ${Prisma.raw(`"sum_${c.name}"`)}`))}` : Prisma.empty} FROM ${from} ${filter} GROUP BY 1 ORDER BY 2 ${way} ${page}`;
    } else {
      const order = i.order_by ? find(i.order_by) : date ? find(date) : null;
      const shown = i.columns?.map(find) ?? cols;
      sql = Prisma.sql`SELECT ${Prisma.join(shown.map(col))} FROM ${from} ${filter} ${order ? Prisma.sql`ORDER BY ${col(order)} ${way} NULLS LAST` : Prisma.empty} ${page}`;
    }
    const rows = await timedQuery<Record<string, unknown>>(sql, SQL_TIMEOUT_MS).catch((e) => { throw new Error(sqlErrorMessage(e)); });
    const days = cols.filter((c) => DAY_ONLY.has(`${name}.${c.name}`)).map((c) => c.name);
    const out = rows.slice(0, max).map((r) => {
      const x = (name === "Event" ? withoutTyped(r) : { ...r }) as Record<string, unknown>;
      for (const d of [...days, ...(i.group_by && days.includes(i.group_by) ? ["group"] : [])]) if (x[d] instanceof Date) x[d] = (x[d] as Date).toISOString().slice(0, 10);
      return x;
    });
    return { table: name, more: rows.length > max, rows: out };
  });
}

export const TABLE_TOOLS: DataTool[] = Object.keys(TABLES).map(tableTool);
