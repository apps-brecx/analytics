// Reading and checking access to saved reports. A report belongs to whoever made it (signed-in person, else this
// browser, see lib/viewer.ts); others see it only when it is shared with the team or with them by name.
import { prisma } from "../db";
import { currentUser } from "../users";
import { viewerId } from "../viewer";
import { Block, Blocks } from "./blocks";

export type Role = "owner" | "edit" | "view";
export type Person = { id: string; name: string; role: "view" | "edit" };
type Row = NonNullable<Awaited<ReturnType<typeof prisma.report.findUnique>>>;

export const people = (v: unknown): Person[] =>
  (Array.isArray(v) ? v : []).filter((p): p is Person => !!p && typeof p.id === "string" && (p.role === "view" || p.role === "edit")).map((p) => ({ id: p.id, name: String(p.name ?? ""), role: p.role }));

export const blocksOf = (v: unknown): Block[] => { const r = Blocks.safeParse(v); return r.success ? r.data : []; };

/** What this viewer may do with a report: its maker owns it; others by name, then by team setting. */
export function roleOf(r: Pick<Row, "ownerId" | "team" | "people" | "isTemplate" | "deletedAt">, viewer: string | null, userId: string | null): Role | null {
  if (r.deletedAt) return viewer && r.ownerId === viewer ? "owner" : null;
  if (viewer && r.ownerId === viewer) return "owner";
  const byName = userId ? people(r.people).find((p) => p.id === userId) : undefined;
  const team = r.team === "edit" || r.team === "view" ? r.team : null;
  if (byName?.role === "edit" || team === "edit") return "edit";
  if (byName || team || r.isTemplate) return "view";
  return null;
}

export async function who() {
  const [viewer, me] = await Promise.all([viewerId(), currentUser()]);
  return { viewer, userId: me?.id ?? null, name: me?.name ?? null };
}

export type ReportCard = {
  id: string; name: string; folder: string; ownerName: string | null; mine: boolean; role: Role; starred: boolean; pinned: boolean;
  updatedAt: string; blocks: Block[]; team: string; shared: boolean; link: boolean; schedules: string[]; alerts: number; isTemplate: boolean; description: string | null;
};

/** Every report this viewer can open (theirs, shared with them, team templates), newest first. */
export async function visibleReports(): Promise<ReportCard[]> {
  const { viewer, userId } = await who();
  const rows = await prisma.report.findMany({
    where: { deletedAt: null, OR: [...(viewer ? [{ ownerId: viewer }] : []), { team: { in: ["view", "edit"] } }, { isTemplate: true }, ...(userId ? [{ people: { array_contains: [{ id: userId }] } }] : [])] },
    include: { marks: { where: { viewerId: viewer ?? "-" } }, schedules: { select: { every: true } }, _count: { select: { alerts: true } } },
    orderBy: { updatedAt: "desc" }, take: 500,
  });
  return rows.flatMap((r) => {
    const role = roleOf(r, viewer, userId);
    if (!role) return [];
    return [{
      id: r.id, name: r.name, folder: r.folder, ownerName: r.ownerName, mine: role === "owner", role, starred: !!r.marks[0]?.starred, pinned: !!r.marks[0]?.pinned,
      updatedAt: r.updatedAt.toISOString(), blocks: blocksOf(r.blocks), team: r.team, shared: r.team !== "none" || people(r.people).length > 0, link: !!r.linkToken,
      schedules: r.schedules.map((s) => s.every), alerts: r._count.alerts, isTemplate: r.isTemplate, description: r.description,
    }];
  });
}

/** Reports this viewer pinned to their side menu. */
export async function pinnedReports(viewer: string | null): Promise<{ id: string; name: string }[]> {
  if (!viewer) return [];
  const marks = await prisma.reportMark.findMany({ where: { viewerId: viewer, pinned: true, report: { deletedAt: null } }, include: { report: { select: { id: true, name: true } } }, take: 20 });
  return marks.map((m) => m.report).sort((a, b) => a.name.localeCompare(b.name));
}

export type ReportFull = ReportCard & {
  people: Person[]; linkToken: string | null; linkHasPassword: boolean; linkExpires: string | null; linkFrozenAt: string | null;
  scheduleList: { id: string; every: string; day: number; hour: number; to: string[]; format: string; range: string; lastSentAt: string | null; lastError: string | null }[];
  alertList: { id: string; metric: string; op: string; value: number; days: number; to: string[]; lastFiredAt: string | null }[];
  deleted: boolean;
};

/** One report with everything its page needs, or null when this viewer can't open it. */
export async function openReport(id: string): Promise<ReportFull | null> {
  if (!/^[a-z0-9]{8,40}$/i.test(id)) return null;
  const { viewer, userId } = await who();
  const r = await prisma.report.findUnique({ where: { id }, include: { marks: { where: { viewerId: viewer ?? "-" } }, schedules: { orderBy: { createdAt: "asc" } }, alerts: { orderBy: { createdAt: "asc" } } } });
  if (!r) return null;
  const role = roleOf(r, viewer, userId);
  if (!role) return null;
  const owner = role === "owner";
  return {
    id: r.id, name: r.name, folder: r.folder, ownerName: r.ownerName, mine: owner, role, starred: !!r.marks[0]?.starred, pinned: !!r.marks[0]?.pinned,
    updatedAt: r.updatedAt.toISOString(), blocks: blocksOf(r.blocks), team: r.team, shared: r.team !== "none" || people(r.people).length > 0, link: !!r.linkToken,
    schedules: r.schedules.map((s) => s.every), alerts: r.alerts.length, isTemplate: r.isTemplate, description: r.description,
    people: people(r.people), linkToken: owner ? r.linkToken : null, linkHasPassword: !!r.linkPassword, linkExpires: r.linkExpires?.toISOString() ?? null,
    linkFrozenAt: (r.linkFrozen as { at?: string } | null)?.at ?? null,
    scheduleList: r.schedules.map((s) => ({ id: s.id, every: s.every, day: s.day, hour: s.hour, to: owner ? s.to : [], format: s.format, range: s.range, lastSentAt: s.lastSentAt?.toISOString() ?? null, lastError: s.lastError })),
    alertList: r.alerts.map((a) => ({ id: a.id, metric: a.metric, op: a.op, value: a.value, days: a.days, to: owner ? a.to : [], lastFiredAt: a.lastFiredAt?.toISOString() ?? null })),
    deleted: !!r.deletedAt,
  };
}

export type SavedCardRow = { id: string; name: string; block: Block; updatedAt: string };

/** This viewer's own saved cards ("My cards"), newest first. */
export async function myCards(viewer: string | null): Promise<SavedCardRow[]> {
  if (!viewer) return [];
  const rows = await prisma.savedCard.findMany({ where: { ownerId: viewer, deletedAt: null }, orderBy: { updatedAt: "desc" }, take: 500 });
  return rows.flatMap((c) => { const b = Block.safeParse(c.block); return b.success && b.data.spec ? [{ id: c.id, name: c.name, block: b.data, updatedAt: c.updatedAt.toISOString() }] : []; });
}

/** One of this viewer's cards (deleted ones too, so they can be brought back), or null. */
export async function openCard(id: string): Promise<(SavedCardRow & { deleted: boolean }) | null> {
  if (!/^[a-z0-9]{8,40}$/i.test(id)) return null;
  const { viewer } = await who();
  const c = viewer ? await prisma.savedCard.findUnique({ where: { id } }) : null;
  if (!c || c.ownerId !== viewer) return null;
  const b = Block.safeParse(c.block);
  return b.success && b.data.spec ? { id: c.id, name: c.name, block: b.data, updatedAt: c.updatedAt.toISOString(), deleted: !!c.deletedAt } : null;
}
