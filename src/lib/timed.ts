// Read queries with a hard time limit, so a slow report is cut off instead of holding the database,
// plus a small in-memory cache for heavy reports that do not need to be second-fresh.
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";

/** Run one read query; Postgres cancels it after `timeoutMs`. */
export async function timedQuery<T>(sql: Prisma.Sql, timeoutMs = 20_000): Promise<T[]> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${Math.round(timeoutMs)}`);
    return tx.$queryRaw<T[]>(sql);
  }, { timeout: timeoutMs + 5000 });
}

const cache = new Map<string, { at: number; v: Promise<unknown> }>();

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
