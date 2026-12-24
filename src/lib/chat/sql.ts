// Read-only SQL for the chat assistant. The model writes the query, so it is
// treated as untrusted text: one SELECT only, inside a READ ONLY transaction
// with a time limit and a row cap, and never against the tables that hold
// sign-ins, settings or raw session recordings.
import { Prisma } from "@prisma/client";
import { prisma } from "../db";

export const BLOCKED_TABLES = ["Connection", "Setting", "ReplayChunk", "AiApp", "Report", "_prisma_migrations"];
// Customers' email addresses and phone numbers (and their hashes) never go to Claude. Names do, so it can name top customers.
export const BLOCKED_COLUMNS = ["emailHash", "phoneHash", "email", "phone",
  // Keys to things outside the dashboard: a shopper's checkout, and someone's sign-in.
  "checkoutToken", "token", "brecxId"];

export const SQL_TIMEOUT_MS = 15_000;
export const SQL_MAX_ROWS = 200;
const MAX_RESULT_CHARS = 40_000;

// Checked against the whole text (strings and comments included), so a name
// can't be hidden in a comment or pieced together and run through a function
// that executes text as SQL (the *_to_xml family, ts_stat, ts_rewrite, dblink).
const DENY: [RegExp, string][] = [
  [/connection/i, "the Connection table is not available"],
  [/setting/i, "the Setting table and server settings are not available"],
  [/set_config/i, "changing server settings is not available"],
  [/replaychunk/i, "raw session recordings are not available (use Replay for recording counts)"],
  [/aiapp/i, "the connected AI apps are not available"],
  [/"Report"/, "saved reports are not available"], // holds the keys of share links; "report" (a column) is fine
  [/checkouttoken|brecxid/i, "that column is not available"],
  [/prisma_migrations/i, "that table is not available"],
  [/emailhash|phonehash/i, "customer email and phone hashes are not available; join on \"customerId\" instead"],
  [/pg_|information_schema/i, "system catalogs and pg_ functions are not available; the tables and columns are listed in your instructions"],
  [/xml|ts_stat|ts_rewrite|dblink|\blo_/i, "that function is not available"],
  [/u&\s*["']/i, "unicode-escaped names are not available"],
];

export type SqlCheck = { ok: true; sql: string } | { ok: false; error: string };

export function checkSql(input: string): SqlCheck {
  const sql = input.trim().replace(/;+\s*$/, "").trim();
  if (!sql) return { ok: false, error: "Empty query." };
  if (sql.length > 8000) return { ok: false, error: "Query too long (8,000 characters at most)." };
  if (sql.includes(";")) return { ok: false, error: "One statement only: remove the semicolon." };
  if (!/^(select|with)\b/i.test(sql)) return { ok: false, error: "Only SELECT queries (optionally starting with WITH) can run." };
  for (const [re, why] of DENY) if (re.test(sql)) return { ok: false, error: `Not allowed: ${why}.` };
  // Outside quoted strings (so channel = 'email' still works): no email or phone columns.
  if (/\b(email|phone)\b/i.test(sql.replace(/'(?:[^']|'')*'/g, "''"))) return { ok: false, error: "Not allowed: customers' email addresses and phone numbers are not available. Count or join customers by \"customerId\" instead." };
  if (/\btoken\b/i.test(sql.replace(/'(?:[^']|'')*'/g, "''"))) return { ok: false, error: "Not allowed: checkout tokens are not available." };
  return { ok: true, sql };
}

const HIDDEN = new Set(BLOCKED_COLUMNS.map((c) => c.toLowerCase()));
const HASH = /\b[a-f0-9]{64}\b/gi; // a SHA-256 in hex, as email and phone fingerprints are kept
// %40: as an address looks inside a link. The look-behind keeps a long run of letters from being tried from every one of them.
const EMAIL = /(?<![\w.+-])[\w.+-]+(@|%40)[\w-]+(\.[\w-]+)+/gi;
const PHONE = /\+\d{10,15}\b/g; // as Shopify and Klaviyo keep them: +13475550123

/** Text with anything shaped like a fingerprint, an email address or a phone number taken out. */
export const hideContacts = (v: string) => v.replace(HASH, "[hidden]").replace(EMAIL, "[email hidden]").replace(PHONE, "[phone hidden]");

/**
 * Plain JSON from whatever the driver returned (BigInt, Decimal, Date, bytes).
 * Also the second line of defence for the contact columns: SELECT *,
 * to_jsonb(row) or a whole-row value can carry them without naming them, so
 * keys with those names are dropped and anything shaped like a hash or an
 * email address is masked.
 */
export function jsonSafe(v: unknown): unknown {
  if (v == null) return null;
  if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return hideContacts(v);
  if (typeof v === "boolean") return v;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return `[${v.byteLength} bytes]`;
  if (Array.isArray(v)) return v.map(jsonSafe);
  if (Prisma.Decimal.isDecimal(v)) return v.toNumber();
  if (typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !HIDDEN.has(k.toLowerCase())).map(([k, x]) => [k, jsonSafe(x)]));
  return String(v);
}

export type SqlResult = { columns: string[]; rows: unknown[][]; rowCount: number; truncated: boolean; note?: string };

export async function runReadOnly(input: string): Promise<SqlResult> {
  const c = checkSql(input);
  if (!c.ok) throw new Error(c.error);
  const raw = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${SQL_TIMEOUT_MS}`);
    return tx.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * FROM (\n${c.sql}\n) AS chat_q LIMIT ${SQL_MAX_ROWS + 1}`);
  }, { timeout: SQL_TIMEOUT_MS + 5000, maxWait: 5000 });

  const over = raw.length > SQL_MAX_ROWS;
  const kept = over ? raw.slice(0, SQL_MAX_ROWS) : raw;
  const columns = (kept.length ? Object.keys(kept[0]) : []).filter((k) => !HIDDEN.has(k.toLowerCase()));
  const rows = kept.map((r) => columns.map((k) => jsonSafe(r[k])));
  // Keep the answer small enough to read: drop rows from the end until it fits.
  let size = 0, fit = rows.length;
  for (let i = 0; i < rows.length; i++) {
    size += JSON.stringify(rows[i]).length + 1;
    if (size > MAX_RESULT_CHARS) { fit = i; break; }
  }
  const truncated = over || fit < rows.length;
  return {
    columns, rows: rows.slice(0, fit), rowCount: fit, truncated,
    ...(truncated ? { note: `Only the first ${fit} rows are shown. Aggregate (GROUP BY, COUNT, SUM) or narrow the WHERE clause to see the rest.` } : {}),
  };
}

/** A database error, shortened to what helps the model fix its query. */
export function sqlErrorMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  const hit = /Message: `([^`]+)`/.exec(m) ?? /ERROR: ([^\n]+)/.exec(m);
  if (/statement timeout|canceling statement/i.test(m)) return `The query ran longer than ${SQL_TIMEOUT_MS / 1000} seconds and was stopped. Narrow the date range or aggregate less data.`;
  if (/read-only transaction/i.test(m)) return "This connection is read-only: only SELECT works.";
  const type = /Failed to deserialize column of type '([^']+)'/.exec(m);
  if (type) return `A column of type ${type[1]} can't be returned as is. Cast it to text (::text) or to a number, e.g. EXTRACT(EPOCH FROM ...) for an interval.`;
  return (hit ? hit[1] : m).slice(0, 600);
}
