// When likely matches may be written onto Klaviyo profiles: each kind of match earns it on its own, on real shoppers, and
// loses it by itself. Opens at 50 checks of which at least 95% were right, and closes as soon as the last 30 days fall below that.
//
// A check is a match we later learned the truth about: the same email on both sides (right), another email or the earlier
// browser coming back (wrong). For cleared cookies the replayed returning visits (matchTest) count as well, but they can't
// see everything (somebody new with the same phone in the same home), so at least 20 real matches must be 95% right too.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { emailClickCounts } from "./shopify-email-clicks";

export type Via = "cleared" | "app" | "email";
type Score = { right: number; wrong: number };
export type Gate = Record<Via, Score & { open: boolean }>;
const NEED = 50, NEED_REAL = 20, MIN_RIGHT = 0.95;
const good = (c: Score, need: number) => c.right + c.wrong >= need && c.right / (c.right + c.wrong) >= MIN_RIGHT;
export const gateOpen = (real: Score, replay: Score = { right: 0, wrong: 0 }) =>
  good(real, NEED_REAL) && good({ right: real.right + replay.right, wrong: real.wrong + replay.wrong }, NEED);

export async function matchGate(): Promise<Gate> {
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [found, tests, email] = await Promise.all([
    prisma.visitor.groupBy({ by: ["matchVia", "matchState"], where: { matchedAt: { gte: since }, matchState: { in: ["confirmed", "wrong", "undone"] } }, _count: true }),
    prisma.webSession.groupBy({ by: ["matchTest"], where: { startedAt: { gte: since }, matchTest: { in: ["right", "wrong"] } }, _count: true }),
    emailClickCounts(),
  ]);
  const real = (via: Via): Score => {
    const n = (right: boolean) => found.filter((r) => (r.matchVia ?? "cleared") === via && (r.matchState === "confirmed") === right).reduce((a, r) => a + r._count, 0);
    return { right: n(true), wrong: n(false) };
  };
  const t = (k: string) => tests.find((r) => r.matchTest === k)?._count ?? 0;
  const cleared = real("cleared"), app = real("app"), replay = { right: t("right"), wrong: t("wrong") };
  return {
    cleared: { right: cleared.right + replay.right, wrong: cleared.wrong + replay.wrong, open: gateOpen(cleared, replay) },
    app: { ...app, open: gateOpen(app) },
    // these are all real visits, by shoppers we already knew
    email: { right: email.right, wrong: email.wrong, open: gateOpen(email) },
  };
}

/** SQL, with the visitor as v and the person as p: a likely match of an open kind, one step away from the browser that gave
 *  this very email. Never through a second likely match, where the doubts would add up. */
export function likelyEnough(gate: Gate): Prisma.Sql {
  const open = (Object.keys(gate) as Via[]).filter((k) => gate[k].open);
  if (!open.length) return Prisma.sql`false`;
  const list = Prisma.join(open);
  return Prisma.sql`(
    (v."matchState" = 'likely' AND COALESCE(v."matchVia", 'cleared') IN (${list}) AND (v."matchOf" = 'click:' || p."emailHash"
      OR EXISTS (SELECT 1 FROM "Visitor" gw WHERE gw.id = v."matchOf" AND gw."saidEmail" = p."emailHash")))
    OR (v."matchState" IS DISTINCT FROM 'likely' AND EXISTS (SELECT 1 FROM "Visitor" gl WHERE gl."matchOf" = v.id AND gl."matchState" = 'likely'
      AND COALESCE(gl."matchVia", 'cleared') IN (${list}) AND gl."saidEmail" = p."emailHash")))`;
}
