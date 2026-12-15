// Read queries with a hard time limit, so a slow report is cut off instead of holding the database,
// plus a small in-memory cache for heavy reports that do not need to be second-fresh.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";

/**
 * Run one read query; Postgres cancels it after `timeoutMs`. These are the big reports, so they also get more
 * sorting memory for their run (the default is about 6 MB, which made them sort on disk).
 */
export async function timedQuery<T>(sql: Prisma.Sql, timeoutMs = 20_000): Promise<T[]> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(`SELECT set_config('statement_timeout', '${Math.round(timeoutMs)}', true), set_config('work_mem', '32MB', true)`);
    return tx.$queryRaw<T[]>(sql);
  }, { timeout: timeoutMs + 5000, maxWait: 15_000 });
}

/** Same as prisma.$queryRaw`...`, but run through timedQuery (time limit + more sorting memory). */
export function timedSql<T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]> {
  return timedQuery<T>(Prisma.sql(strings, ...values), 60_000);
}

// Kept on globalThis: pages and the live-sync scheduler are bundled apart, and the scheduler warms this cache for the pages.
const g = globalThis as unknown as { reportCache?: Map<string, { at: number; v: Promise<unknown> }> };
const cache = (g.reportCache ??= new Map());

/** Keep a result for `ttlMs`; callers asking at the same time share one run. A failed run is not kept. */
export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as Promise<T>;
  const v = fn();
  cache.set(key, { at: Date.now(), v });
  v.catch(() => { if (cache.get(key)?.v === v) cache.delete(key); });
  if (cache.size > 50) for (const [k, x] of cache) if (Date.now() - x.at > ttlMs) cache.delete(k);
  return v;
}

const inFlight = new Map<string, Promise<unknown>>();

/**
 * Callers asking for the same thing at the same moment (a page and the totals it shows both reading the
 * same figures) share one database run. Nothing is kept once it finishes, so every new request reads fresh.
 */
export function shared<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = inFlight.get(key);
  if (hit) return hit as Promise<T>;
  const v = fn().finally(() => { if (inFlight.get(key) === v) inFlight.delete(key); });
  inFlight.set(key, v);
  return v;
}

// ---------------------------------------------------------------- kept warm while in use
type Hot = { at: number; v: Promise<unknown>; ttl: number; fn: () => Promise<unknown>; used: number; busy?: boolean };
const gh = globalThis as unknown as { hotCache?: Map<string, Hot>; hotTimer?: NodeJS.Timeout };
const hotCache = (gh.hotCache ??= new Map());
const IN_USE_MS = 10 * 60_000;

/**
 * For heavy reports over many days of visits: a result is reused for `ttlMs` (so it is never older than that), and while
 * someone has looked at it in the last 10 minutes it is re-read in the background just before it runs out, one report at a
 * time. Pages that are in use then open from memory instead of waiting on the database, and the figures stay at most
 * `ttlMs` old. Reports nobody opens are not re-read.
 */
export function hot<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = hotCache.get(key);
  if (hit && now - hit.at < hit.ttl) { hit.used = now; return hit.v as Promise<T>; }
  const v = fn();
  hotCache.set(key, { at: now, v, ttl: ttlMs, fn, used: now });
  v.catch(() => { if (hotCache.get(key)?.v === v) hotCache.delete(key); });
  gh.hotTimer ??= setInterval(() => { void refreshHot(); }, 15_000);
  gh.hotTimer.unref?.();
  return v;
}

let refreshing = false;
/** Re-read, one at a time, every report still in use that runs out within the next 25 seconds; forget the rest. */
export async function refreshHot(): Promise<number> {
  if (refreshing) return 0;
  refreshing = true;
  let n = 0;
  try {
    for (const [key, e] of [...hotCache.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (Date.now() - e.used > IN_USE_MS) { if (!e.busy) hotCache.delete(key); continue; }
      if (e.busy || Date.now() - e.at < e.ttl - 25_000) continue;
      e.busy = true;
      const started = Date.now();
      try {
        const val = await e.fn();
        const cur = hotCache.get(key);
        if (cur === e) { e.v = Promise.resolve(val); e.at = started; }
        n++;
      } catch { /* keep the last good result until it runs out; the next page view reads again */ } finally { e.busy = false; }
    }
  } finally { refreshing = false; }
  return n;
}
