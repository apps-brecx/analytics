// Read queries with a hard time limit, so a slow report is cut off instead of holding the database,
// plus a small in-memory cache for heavy reports that do not need to be second-fresh.
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";

/**
 * Run one read query; Postgres cancels it after `timeoutMs`. These are the big reports, so they also get more
 * sorting memory for their run (the default is about 6 MB, which made them sort on disk).
 */
export async function timedQuery<T>(sql: Prisma.Sql, timeoutMs = 20_000): Promise<T[]> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(`SELECT set_config('statement_timeout', '${Math.round(timeoutMs)}', true), set_config('work_mem', '32MB', true)`);
    return tx.$queryRaw<T[]>(sql);
  }, { timeout: timeoutMs + 5000 });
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
