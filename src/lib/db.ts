import { PrismaClient } from "@prisma/client";

const SLOW_MS = Number(process.env.SLOW_QUERY_MS ?? 400);

function create() {
  const client = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  // Any database read or write that takes longer than SLOW_QUERY_MS (default 400 ms) is written to the service log as
  // "[slow-query] <ms> <statement>", so slow pages can be traced to the exact query. Only the statement is logged: values and quoted text in it are blanked out.
  client.$on("query", (e) => {
    if (e.duration < SLOW_MS) return;
    console.log(`[slow-query] ${e.duration}ms ${e.query.replace(/'(?:[^']|'')*'/g, "'…'").replace(/\s+/g, " ").slice(0, 300)}`);
  });
  return client;
}

const g = globalThis as unknown as { prisma?: PrismaClient };
export const prisma = g.prisma ?? create();
// One client per process: route handlers and the live-sync scheduler are bundled apart and would otherwise each open a pool.
g.prisma = prisma;
