// The team's own visits to the store ("internal traffic"): not recorded, and left out of every
// visit count. A visit is the team's when
// - it comes from an internet address on the list (Setting internal_traffic), checked by our server
//   when the store page asks for the recorder or sends a recording piece (both go straight to our
//   server, so it sees the real address; events go through the store's Cloudflare route, which hides it),
// - the browser is marked as a team browser: every browser signed in to this dashboard (the
//   _sa_staff cookie on .syruvia.com, plus the browser's own visitor id), or one that opened
//   syruvia.com/?sa_internal=1 (a phone, say),
// - it is Shopify's theme editor or a theme/app preview, or it was opened from Shopify admin,
// - it was opened with the Replay button on a recording (public/store-replay.js),
// - the browser belongs to a person whose email is a team member's.
// Such visits get WebSession.internal (the reason) and isBot = true, so every count that leaves
// bots out leaves them out too. Nothing is deleted; unmarking a browser puts its visits back.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { parseUa } from "./collector";
import { CERTAIN } from "./signal-match";

export type InternalIp = { ip: string; label: string; at: string; by: string | null };
export type InternalConfig = { ips: InternalIp[] };
const KEY = "internal_traffic";
export const REASONS = ["ip", "browser", "team", "editor", "preview", "admin", "replay"] as const;
export type Reason = (typeof REASONS)[number];
export const REASON_LABEL: Record<Reason, string> = {
  ip: "on a team internet address",
  browser: "team phone or browser (switch link)",
  team: "browser signed in to this dashboard",
  editor: "Shopify theme editor",
  preview: "theme or app preview",
  admin: "opened from Shopify admin",
  replay: "Replay button on a recording",
};
export const isReason = (v: unknown): v is Reason => typeof v === "string" && (REASONS as readonly string[]).includes(v);

let cached: { at: number; cfg: InternalConfig } | null = null;
export async function internalConfig(): Promise<InternalConfig> {
  if (cached && Date.now() - cached.at < 60_000) return cached.cfg;
  let cfg: InternalConfig = { ips: [] };
  try {
    const s = await prisma.setting.findUnique({ where: { key: KEY } });
    const v = s?.value as Partial<InternalConfig> | undefined;
    if (v && Array.isArray(v.ips)) cfg = { ips: v.ips.filter((x) => x && typeof x.ip === "string") };
  } catch { /* keep empty */ }
  cached = { at: Date.now(), cfg };
  return cfg;
}
async function saveConfig(cfg: InternalConfig) {
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: cfg }, update: { value: cfg } });
  cached = { at: Date.now(), cfg };
}

/** The visitor's internet address as our server sees it (Render puts the real one first in x-forwarded-for). */
export function clientIp(h: Headers): string | null {
  const raw = h.get("cf-connecting-ip") || h.get("true-client-ip") || (h.get("x-forwarded-for") || "").split(",")[0] || h.get("x-real-ip") || "";
  return normalIp(raw);
}

/** IPv4 as is; IPv6 written out in full (8 groups). Null when it isn't an address. */
export function normalIp(raw: string): string | null {
  let s = raw.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (s.startsWith("::ffff:") && /^\d+\.\d+\.\d+\.\d+$/.test(s.slice(7))) s = s.slice(7);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return s.split(".").every((p) => Number(p) <= 255) ? s.split(".").map(Number).join(".") : null;
  if (!/^[0-9a-f:]+$/.test(s) || !s.includes(":")) return null;
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const groups = [...head, ...Array(Math.max(0, fill)).fill("0"), ...tail];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.padStart(4, "0")).join(":");
}

/** What an address on the list covers: the exact IPv4 address, or the whole IPv6 network (first 4 groups),
 *  since phones and computers on the same home or office internet change the last part of IPv6 all the time. */
export function ipKey(ip: string): string {
  return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") + "::/64" : ip;
}
export function showIp(ip: string): string {
  if (!ip.includes(":")) return ip;
  return ip.split(":").slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

export async function isInternalIp(ip: string | null): Promise<boolean> {
  if (!ip) return false;
  const { ips } = await internalConfig();
  if (!ips.length) return false;
  const k = ipKey(ip);
  return ips.some((x) => ipKey(x.ip) === k);
}

export async function addInternalIp(ip: string, label: string, by: string | null) {
  const n = normalIp(ip);
  if (!n) throw new Error("That isn't an internet address.");
  const cfg = await internalConfig();
  if (cfg.ips.some((x) => ipKey(x.ip) === ipKey(n))) return cfg;
  const next = { ips: [...cfg.ips, { ip: n, label: label.trim().slice(0, 60) || "Team", at: new Date().toISOString(), by }].slice(-50) };
  await saveConfig(next);
  return next;
}
export async function removeInternalIp(ip: string) {
  const cfg = await internalConfig();
  await saveConfig({ ips: cfg.ips.filter((x) => x.ip !== ip) });
}

// Sessions already known to be the team's, so recording pieces from them are dropped without a lookup.
const known = new Map<string, boolean>();
function remember(id: string, v: boolean) {
  if (known.size > 5000) known.clear();
  known.set(id, v);
}

/** Mark one visit as the team's (no change if it already is). */
export async function markSession(sessionId: string, why: Reason) {
  remember(sessionId, true);
  await prisma.$executeRaw`UPDATE "WebSession" SET internal = ${why}, "isBot" = true WHERE id = ${sessionId} AND internal IS NULL`;
}

/** True when this visit is already marked as the team's (cached per server process). */
export async function sessionIsInternal(sessionId: string): Promise<boolean> {
  const k = known.get(sessionId);
  if (k !== undefined) return k;
  const r = await prisma.webSession.findUnique({ where: { id: sessionId }, select: { internal: true } });
  if (!r) return false; // not saved yet: ask again next time
  remember(sessionId, !!r.internal);
  return !!r.internal;
}

/** Mark browsers (visitor ids) as the team's, with every visit they made. Returns visits newly marked. */
export async function markVisitors(ids: string[], why: Reason): Promise<number> {
  if (!ids.length) return 0;
  await prisma.visitor.updateMany({ where: { id: { in: ids }, internal: null }, data: { internal: why } });
  const n = await prisma.$executeRaw`UPDATE "WebSession" SET internal = ${why}, "isBot" = true WHERE "visitorId" IN (${Prisma.join(ids)}) AND internal IS NULL`;
  known.clear();
  return n;
}

/** Count these browsers like shoppers again: their visits come back, unless the browser itself is a bot
 *  or the visit was the theme editor / a preview / opened from admin. */
export async function unmarkVisitors(ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  await prisma.visitor.updateMany({ where: { id: { in: ids } }, data: { internal: null } });
  const rows = await prisma.webSession.findMany({ where: { visitorId: { in: ids }, internal: { in: ["team", "browser"] } }, select: { id: true, userAgent: true, human: true } });
  // botAt cleared: the bot-score task scores these visits again on its next run.
  for (const r of rows) await prisma.webSession.update({ where: { id: r.id }, data: { internal: null, isBot: parseUa(r.userAgent ?? "").isBot || r.human === false, botAt: null } });
  known.clear();
  return rows.length;
}

/** Past and ongoing visits we can recognise without an address: browsers of people whose email is a
 *  team member's, and visits that opened the theme editor, a preview, or came from Shopify admin.
 *  Runs hourly; cheap when there is nothing new. */
export async function markKnownTeamVisits(): Promise<{ visits: number }> {
  let visits = 0;
  const team = await prisma.$queryRaw<{ id: string }[]>`
    SELECT v.id FROM "Visitor" v JOIN "Person" p ON p.id = v."personId"
     WHERE v.internal IS NULL AND ${CERTAIN} AND p."emailHash" IN (SELECT encode(sha256(convert_to(lower(trim(email)), 'UTF8')), 'hex') FROM "TeamMember")`;
  visits += await markVisitors(team.map((t) => t.id), "team");
  const since = new Date(Date.now() - 400 * 86_400_000);
  visits += await prisma.$executeRaw`
    UPDATE "WebSession" s SET internal = 'preview', "isBot" = true
     WHERE s.internal IS NULL AND s."startedAt" >= ${since} AND EXISTS (
       SELECT 1 FROM "Event" e WHERE e."sessionId" = s.id AND e.type = 'page_view'
          AND e.url ~ '[?&](oseid|preview_theme_id|vfs_theme_preview|_fd=0|dripline_preview)')`;
  visits += await prisma.$executeRaw`
    UPDATE "WebSession" s SET internal = 'admin', "isBot" = true
     WHERE s.internal IS NULL AND s."startedAt" >= ${since} AND s.referrer ~ '^https://admin\\.shopify\\.com/'`;
  if (visits) known.clear();
  return { visits };
}

/** How many visits were left out as the team's, by reason, since a date. */
export async function internalCounts(since: Date) {
  const rows = await prisma.$queryRaw<{ internal: string; n: number; rec: number }[]>`
    SELECT s.internal, COUNT(*)::int n, COUNT(r."sessionId")::int rec FROM "WebSession" s LEFT JOIN "Replay" r ON r."sessionId" = s.id
     WHERE s.internal IS NOT NULL AND s."startedAt" >= ${since} GROUP BY 1 ORDER BY 2 DESC`;
  return rows;
}
