// Run a job by name: npx tsx scripts/run.ts <job> [args]
import { prisma } from "../src/lib/db";
import { JOBS } from "../src/lib/jobs";
const [name, ...args] = process.argv.slice(2);
const job = JOBS[name as keyof typeof JOBS];
if (!job) { console.error(`Unknown job. One of: ${Object.keys(JOBS).join(", ")}`); process.exit(1); }
const mark = (ok: boolean, message: string | null) =>
  prisma.syncStatus.upsert({ where: { source: name }, create: { source: name, ranAt: new Date(), ok, message }, update: { ranAt: new Date(), ok, message } }).catch(() => {});
// Repair for the 3_veeqo migration: its first run (2026-12-14) was cancelled while it waited on a table lock,
// and a later run can give up on its lock timeout. Either leaves it marked "failed", which makes
// `prisma migrate deploy` refuse every deploy. It ran in one transaction, so nothing was half-applied:
// mark it rolled back (what `prisma migrate resolve --rolled-back 3_veeqo` does) so the next deploy applies it.
const healMigration = () =>
  prisma.$executeRaw`UPDATE "_prisma_migrations" SET rolled_back_at = now() WHERE migration_name = '3_veeqo' AND finished_at IS NULL AND rolled_back_at IS NULL`
    .then((n) => { if (n) console.log("marked the unfinished 3_veeqo migration as rolled back"); })
    .catch((e) => console.error("migration repair skipped:", (e as Error).message));

healMigration().then(() => job.run(args))
  .then(async (r) => { console.log(JSON.stringify(r, null, 1).slice(0, 2000)); await mark(true, JSON.stringify(r).slice(0, 500)); await prisma.$disconnect(); })
  .catch(async (e) => { console.error(e); await mark(false, String((e as Error).message).slice(0, 500)); await prisma.$disconnect(); process.exit(1); });
