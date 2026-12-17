// Read-only queries for the bot API. Session rows reuse the same friction rules as the
// Recordings page (src/lib/site/flags.ts). No customer names or emails are returned.
import { Prisma } from "@prisma/client";
import type { FlagKey } from "../site/flags";
import { FLAG_BY_KEY, sessionMarks } from "../site/flags";
import { HUMAN, n, outcomeOf } from "../site/common";
import { FUNNEL } from "../events";
import { prisma } from "../db";
import { timedSql } from "../timed";
import { dayKey, utcBounds } from "../tz";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SESSION_LIMIT = 100;
const ANALYSIS_LIMIT = 50;

export type BotSessionFilter = {
  from: Date | null;
  to: Date | null;
  flag: FlagKey | null;
  hasReplay: boolean | null;
  converted: boolean | null;
  limit: number;
  offset: number;
};

export type BotAnalysisFilter = {
  from: Date | null;
  to: Date | null;
  kind: "all" | "session" | "group";
  limit: number;
  offset: number;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function intParam(raw: string | null, fallback: number, max: number): number | null {
  if (raw == null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  if (n > max) return null;
  return n;
}

function boolParam(raw: string | null): boolean | null | "bad" {
  if (raw == null || raw === "") return null;
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return "bad";
}

/** Inclusive store-timezone days. Null when both ends are omitted. */
function dayRange(from: string | null, to: string | null): { from: Date; to: Date } | null | "bad" {
  if (!from && !to) return null;
  if (!from || !to || !DAY.test(from) || !DAY.test(to) || from > to) return "bad";
  const bounds = utcBounds({ from, to });
  if (Number.isNaN(bounds.gte.getTime()) || dayKey(bounds.gte) !== from) return "bad";
  return { from: bounds.gte, to: bounds.lt };
}

export function isFlagKey(s: string): s is FlagKey {
  return Object.prototype.hasOwnProperty.call(FLAG_BY_KEY, s);
}

export function funnelStep(step: number): string {
  return [...FUNNEL].reverse().find((f) => step >= f.step)?.label ?? "Visited";
}

export function parseSessionQuery(url: URL): Parsed<BotSessionFilter> {
  const q = url.searchParams;
  const range = dayRange(q.get("from"), q.get("to"));
  if (range === "bad") return { ok: false, error: "from and to must be YYYY-MM-DD store days, with from on or before to." };
  const flagRaw = q.get("flag");
  if (flagRaw && !isFlagKey(flagRaw)) return { ok: false, error: "Unknown flag." };
  const hasReplay = boolParam(q.get("hasReplay"));
  if (hasReplay === "bad") return { ok: false, error: "hasReplay must be true or false." };
  const converted = boolParam(q.get("converted"));
  if (converted === "bad") return { ok: false, error: "converted must be true or false." };
  const limit = intParam(q.get("limit"), 50, SESSION_LIMIT);
  const offset = intParam(q.get("offset"), 0, 100_000);
  if (limit == null || offset == null) return { ok: false, error: `limit must be 0–${SESSION_LIMIT} and offset must be 0–100000.` };
  return { ok: true, value: { from: range?.from ?? null, to: range?.to ?? null, flag: flagRaw && isFlagKey(flagRaw) ? flagRaw : null, hasReplay, converted, limit, offset } };
}

export function parseAnalysisQuery(url: URL): Parsed<BotAnalysisFilter> {
  const q = url.searchParams;
  const range = dayRange(q.get("from"), q.get("to"));
  if (range === "bad") return { ok: false, error: "from and to must be YYYY-MM-DD store days, with from on or before to." };
  const kindRaw = q.get("kind") || "all";
  if (kindRaw !== "all" && kindRaw !== "session" && kindRaw !== "group") return { ok: false, error: "kind must be all, session, or group." };
  const limit = intParam(q.get("limit"), 20, ANALYSIS_LIMIT);
  const offset = intParam(q.get("offset"), 0, 100_000);
  if (limit == null || offset == null) return { ok: false, error: `limit must be 0–${ANALYSIS_LIMIT} and offset must be 0–100000.` };
  return { ok: true, value: { from: range?.from ?? null, to: range?.to ?? null, kind: kindRaw, limit, offset } };
}

type SessionRow = {
  id: string; visitorId: string; startedAt: Date; endedAt: Date; landingPage: string | null; exitPath: string | null;
  channel: string; source: string | null; medium: string | null; campaign: string | null; device: string | null;
  browser: string | null; os: string | null; country: string | null; region: string | null; pageviews: number;
  engagedMs: number; maxStep: number; orderId: string | null; revenue: unknown; rageClicks: number; deadClicks: number;
  errors: number; hasReplay: boolean;
};

function sessionWhere(f: BotSessionFilter): Prisma.Sql {
  const parts: Prisma.Sql[] = [HUMAN];
  if (f.from && f.to) parts.push(Prisma.sql`s."startedAt" >= ${f.from} AND s."startedAt" < ${f.to}`);
  if (f.flag) parts.push(FLAG_BY_KEY[f.flag].sql);
  if (f.hasReplay === true) parts.push(Prisma.sql`r."sessionId" IS NOT NULL`);
  if (f.hasReplay === false) parts.push(Prisma.sql`r."sessionId" IS NULL`);
  if (f.converted === true) parts.push(Prisma.sql`(s."maxStep" >= 10 OR s."orderId" IS NOT NULL)`);
  if (f.converted === false) parts.push(Prisma.sql`s."maxStep" < 10 AND s."orderId" IS NULL`);
  return Prisma.join(parts, " AND ");
}

const FROM = Prisma.sql`FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id`;

/** One page of visits for the bot, with the friction flags each row meets. */
export async function listBotSessions(f: BotSessionFilter) {
  const where = sessionWhere(f);
  const [rows, [count]] = await Promise.all([
    timedSql<SessionRow>`
      SELECT s.id, s."visitorId", s."startedAt", s."endedAt", s."landingPage", s."exitPath",
             s.channel, s.source, s.medium, s.campaign, s.device, s.browser, s.os, s.country, s.region,
             s.pageviews, s."engagedMs", s."maxStep", s."orderId", s.revenue,
             s."rageClicks", s."deadClicks", s.errors, (r."sessionId" IS NOT NULL) "hasReplay"
        ${FROM} WHERE ${where}
       ORDER BY s."startedAt" DESC
       LIMIT ${f.limit} OFFSET ${f.offset}`,
    timedSql<{ n: number }>`SELECT COUNT(*)::int n ${FROM} WHERE ${where}`,
  ]);
  const marks = await sessionMarks(rows.map((r) => String(r.id)));
  const sessions = rows.map((r) => {
    const id = String(r.id);
    const maxStep = n(r.maxStep);
    const orderId = (r.orderId as string | null) ?? null;
    const flags = marks.get(id)?.flags ?? [];
    return {
      id,
      visitorId: String(r.visitorId),
      startedAt: new Date(r.startedAt).toISOString(),
      endedAt: new Date(r.endedAt).toISOString(),
      landingPage: r.landingPage,
      exitPath: r.exitPath,
      channel: r.channel,
      source: r.source,
      medium: r.medium,
      campaign: r.campaign,
      device: r.device,
      browser: r.browser,
      os: r.os,
      country: r.country,
      region: r.region,
      pageviews: n(r.pageviews),
      engagedMs: n(r.engagedMs),
      maxStep,
      step: funnelStep(maxStep),
      orderId,
      revenue: r.revenue == null ? null : n(r.revenue),
      rageClicks: n(r.rageClicks),
      deadClicks: n(r.deadClicks),
      errors: n(r.errors),
      hasReplay: Boolean(r.hasReplay),
      converted: outcomeOf({ maxStep, orderId, pageviews: n(r.pageviews), engagedMs: n(r.engagedMs) }) === "purchased",
      flags: flags.map((key) => ({ key, label: FLAG_BY_KEY[key].label, why: FLAG_BY_KEY[key].why })),
    };
  });
  return { sessions, total: n(count?.n), limit: f.limit, offset: f.offset };
}

function iso(d: Date): string {
  return new Date(d).toISOString();
}
function cost(v: unknown): number | null {
  if (v == null) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

type AnalysisDb = {
  sessionId: string; visitorId: string; status: string; createdAt: Date; updatedAt: Date; model: string | null;
  speed: string | null; report: unknown; costUsd: unknown; error: string | null; requestedBy: string | null;
};
type GroupDb = {
  id: string; status: string; createdAt: Date; updatedAt: Date; sessionIds: string[]; listId: string | null;
  requestedBy: string | null; model: string | null; report: unknown; costUsd: unknown; error: string | null;
};

/** Saved visit breakdowns and several-visit breakdowns. `kind` picks one table or both. */
export async function listBotAnalyses(f: BotAnalysisFilter) {
  const createdAt = f.from && f.to ? { gte: f.from, lt: f.to } : undefined;
  const where = createdAt ? { createdAt } : {};
  const sessionsWanted = f.kind !== "group";
  const groupsWanted = f.kind !== "session";
  const [sessions, groups, sessionTotal, groupTotal] = await Promise.all([
    sessionsWanted ? prisma.sessionAnalysis.findMany({ where, orderBy: { createdAt: "desc" }, take: f.limit, skip: f.offset }) : Promise.resolve([]),
    groupsWanted ? prisma.visitGroupAnalysis.findMany({ where, orderBy: { createdAt: "desc" }, take: f.limit, skip: f.offset }) : Promise.resolve([]),
    sessionsWanted ? prisma.sessionAnalysis.count({ where }) : Promise.resolve(0),
    groupsWanted ? prisma.visitGroupAnalysis.count({ where }) : Promise.resolve(0),
  ]);
  return {
    sessions: (sessions as AnalysisDb[]).map((a) => ({
      sessionId: a.sessionId, visitorId: a.visitorId, status: a.status, createdAt: iso(a.createdAt), updatedAt: iso(a.updatedAt),
      model: a.model, speed: a.speed, report: a.report, costUsd: cost(a.costUsd), error: a.error, requestedBy: a.requestedBy,
    })),
    groups: (groups as GroupDb[]).map((g) => ({
      id: g.id, status: g.status, createdAt: iso(g.createdAt), updatedAt: iso(g.updatedAt), sessionIds: g.sessionIds,
      listId: g.listId, requestedBy: g.requestedBy, model: g.model, report: g.report, costUsd: cost(g.costUsd), error: g.error,
    })),
    sessionTotal, groupTotal, limit: f.limit, offset: f.offset,
  };
}
