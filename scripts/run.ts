// Run a job by name: npx tsx scripts/run.ts <job> [args]
import { prisma } from "../src/lib/db";
import { JOBS } from "../src/lib/jobs";
const [name, ...args] = process.argv.slice(2);
const job = JOBS[name as keyof typeof JOBS];
if (!job) { console.error(`Unknown job. One of: ${Object.keys(JOBS).join(", ")}`); process.exit(1); }
const mark = (ok: boolean, message: string | null) =>
  prisma.syncStatus.upsert({ where: { source: name }, create: { source: name, ranAt: new Date(), ok, message }, update: { ranAt: new Date(), ok, message } }).catch(() => {});
job.run(args)
  .then(async (r) => { console.log(JSON.stringify(r, null, 1).slice(0, 2000)); await mark(true, JSON.stringify(r).slice(0, 500)); await prisma.$disconnect(); })
  .catch(async (e) => { console.error(e); await mark(false, String((e as Error).message).slice(0, 500)); await prisma.$disconnect(); process.exit(1); });
