import { PrismaClient } from "@prisma/client";

const g = globalThis as unknown as { prisma?: PrismaClient };
export const prisma = g.prisma ?? new PrismaClient();
// One client per process: route handlers and the live-sync scheduler are bundled apart and would otherwise each open a pool.
g.prisma = prisma;
