"use server";
// Saving and sharing custom reports. Only the maker (or someone given "can edit") changes a report; sharing, links,
// emails and deleting stay with the maker.
import { randomBytes } from "node:crypto";
import { hashLinkPassword as hash } from "@/lib/reports/link";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireEditor, requireOwner } from "@/lib/connect/owner";
import { currentUser, listUsers } from "@/lib/users";
import { ensureViewerId } from "@/lib/viewer";
import { Blocks, type Block } from "@/lib/reports/blocks";
import { METRIC } from "@/lib/reports/catalog";
import { blocksOf, people, roleOf, type Person } from "@/lib/reports/store";
import { TEMPLATES } from "@/lib/reports/templates";
import { CARDS } from "@/lib/metrics";
import { DEFAULT_STRIP, LAYOUT_KEY, cleanLayout, defaultLayout, newId as homeBlockId, personalLayoutKey, withNewBlocks } from "@/lib/home-layout";

type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const clean = (v: unknown, max = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const okId = (id: unknown) => typeof id === "string" && /^[a-z0-9]{8,40}$/i.test(id);

async function me() {
  await requireOwner();
  const [viewer, user] = await Promise.all([ensureViewerId(), currentUser()]);
  return { viewer, userId: user?.id ?? null, name: user?.name ?? "You" };
}

async function load(id: unknown, need: "edit" | "owner") {
  const m = await me();
  if (!okId(id)) throw new Error("That report was not found.");
  const r = await prisma.report.findUnique({ where: { id: id as string } });
  const role = r ? roleOf(r, m.viewer, m.userId) : null;
  if (!r || !role) throw new Error("That report was not found, or it isn't shared with you.");
  if (need === "owner" && role !== "owner") throw new Error("Only the person who made this report can do that.");
  if (need === "edit" && role === "view") throw new Error("You can view this report. Make your own copy to change it.");
  return { r, m, role };
}

const touched = (id?: string) => { revalidatePath("/reports"); if (id) revalidatePath(`/reports/${id}`); };

async function version(reportId: string, by: string, note: string, name: string, blocks: Block[]) {
  await prisma.reportVersion.create({ data: { reportId, by, note: clean(note, 200), name, blocks } });
  // Keep the newest 60.
  const old = await prisma.reportVersion.findMany({ where: { reportId }, orderBy: { at: "desc" }, skip: 60, select: { id: true } });
  if (old.length) await prisma.reportVersion.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
}

/** A new report: empty, from a template, or from blocks the builder or AI made. */
export async function createReport(input: { name?: string; template?: string; blocks?: unknown; note?: string }): Promise<{ ok: true; id: string } | Fail> {
  try {
    await requireOwner();
    const m = await me();
    const t = input.template ? TEMPLATES.find((x) => x.key === input.template) : null;
    const parsed = input.blocks === undefined ? null : Blocks.safeParse(input.blocks);
    if (parsed && !parsed.success) return fail("That report couldn't be read.");
    const blocks = t ? t.blocks() : parsed?.data ?? [];
    const name = clean(input.name) || t?.name || "Untitled report";
    const r = await prisma.report.create({ data: { ownerId: m.viewer, ownerName: m.name === "You" ? null : m.name, name, blocks } });
    await version(r.id, m.name, input.note ?? (t ? `Made from the "${t.name}" template` : "Started the report"), name, blocks);
    touched();
    return { ok: true, id: r.id };
  } catch (e) { return fail((e as Error).message); }
}

/** Save a report's name, folder and blocks. Each save with a note is kept in version history. */
export async function saveReport(id: string, input: { name?: string; folder?: string; blocks?: unknown; note?: string; description?: string }): Promise<{ ok: true } | Fail> {
  try {
    await requireOwner();
    const { r, m } = await load(id, "edit");
    const data: { name?: string; folder?: string; blocks?: Block[]; description?: string } = {};
    if (input.name !== undefined) data.name = clean(input.name) || r.name;
    if (input.folder !== undefined) data.folder = clean(input.folder, 60);
    if (input.description !== undefined) data.description = clean(input.description, 300);
    if (input.blocks !== undefined) {
      const p = Blocks.safeParse(input.blocks);
      if (!p.success) return fail("That change couldn't be saved: the report didn't read right.");
      data.blocks = p.data;
    }
    await prisma.report.update({ where: { id: r.id }, data });
    if (input.note) await version(r.id, m.name, input.note, data.name ?? r.name, data.blocks ?? blocksOf(r.blocks));
    touched(r.id);
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}

/** This person's own star and side-menu pin. */
export async function markReport(id: string, mark: { starred?: boolean; pinned?: boolean }): Promise<{ ok: true } | Fail> {
  try {
    await requireOwner();
    const { r, m } = await viewable(id);
    const data = { ...(mark.starred !== undefined ? { starred: !!mark.starred } : {}), ...(mark.pinned !== undefined ? { pinned: !!mark.pinned } : {}) };
    await prisma.reportMark.upsert({ where: { reportId_viewerId: { reportId: r.id, viewerId: m.viewer } }, create: { reportId: r.id, viewerId: m.viewer, ...data }, update: data });
    touched(r.id);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}

async function viewable(id: string) {
  const m = await me();
  const r = okId(id) ? await prisma.report.findUnique({ where: { id } }) : null;
  if (!r || !roleOf(r, m.viewer, m.userId)) throw new Error("That report was not found.");
  return { r, m, role: "view" as const };
}

/** Your own copy of any report you can open (shared ones and templates included). */
export async function duplicateReport(id: string): Promise<{ ok: true; id: string } | Fail> {
  try {
    await requireOwner();
    const { r, m } = await viewable(id);
    const blocks = blocksOf(r.blocks);
    const name = r.isTemplate ? r.name : `${r.name} (copy)`;
    const c = await prisma.report.create({ data: { ownerId: m.viewer, ownerName: m.name === "You" ? null : m.name, name, folder: r.ownerId === m.viewer ? r.folder : "", blocks } });
    await version(c.id, m.name, `Copied from "${r.name}"`, name, blocks);
    touched();
    return { ok: true, id: c.id };
  } catch (e) { return fail((e as Error).message); }
}

/** Delete (kept 30 days: it can be brought back from the Reports page until then). */
/** Throw away a report that was only just made for a chart the person then cancelled (AI or New report), so no
 *  empty or unwanted report is left behind. Only for a fresh report nobody else can see; otherwise nothing happens. */
export async function discardNewReport(id: string): Promise<{ ok: true } | Fail> {
  try {
    await requireOwner();
    const { r } = await load(id, "owner");
    const fresh = Date.now() - r.createdAt.getTime() < 2 * 60 * 60_000 && r.team === "none" && !r.linkToken && !r.isTemplate && people(r.people).length === 0;
    if (fresh) await prisma.report.delete({ where: { id: r.id } });
    touched();
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}

export async function deleteReport(id: string, undo = false): Promise<{ ok: true } | Fail> {
  try {
    await requireOwner();
    const { r } = await load(id, "owner");
    await prisma.report.update({ where: { id: r.id }, data: { deletedAt: undo ? null : new Date() } });
    touched(r.id);
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}

export async function listVersions(id: string): Promise<{ ok: true; versions: { id: string; at: string; by: string; note: string }[] } | Fail> {
  try {
    await requireOwner();
    const { r } = await viewable(id);
    const v = await prisma.reportVersion.findMany({ where: { reportId: r.id }, orderBy: { at: "desc" }, take: 60, select: { id: true, at: true, by: true, note: true } });
    return { ok: true, versions: v.map((x) => ({ ...x, at: x.at.toISOString() })) };
  } catch (e) { return fail((e as Error).message); }
}

export async function restoreVersion(id: string, versionId: string): Promise<{ ok: true } | Fail> {
  try {
    await requireOwner();
    const { r, m } = await load(id, "edit");
    const v = await prisma.reportVersion.findFirst({ where: { id: String(versionId), reportId: r.id } });
    if (!v) return fail("That version was not found.");
    const blocks = blocksOf(v.blocks);
    await prisma.report.update({ where: { id: r.id }, data: { name: v.name, blocks } });
    await version(r.id, m.name, `Went back to the version from ${v.at.toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`, v.name, blocks);
    touched(r.id);
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}

/** Team members who can be picked by name in Share. */
export async function teamForSharing(): Promise<{ ok: true; people: { id: string; name: string }[]; me: string | null } | Fail> {
  try {
    await requireOwner();
    const [users, u] = await Promise.all([listUsers(), currentUser()]);
    return { ok: true, people: users.map((x) => ({ id: x.id, name: x.name })), me: u?.id ?? null };
  } catch (e) { return fail((e as Error).message); }
}

export async function setSharing(id: string, input: { team?: string; people?: Person[] }): Promise<{ ok: true } | Fail> {
  try {
    await requireOwner();
    const { r } = await load(id, "owner");
    const data: { team?: string; people?: Person[] } = {};
    if (input.team !== undefined) data.team = ["none", "view", "edit"].includes(input.team) ? input.team : "none";
    if (input.people !== undefined) {
      const known = new Map((await listUsers()).map((u) => [u.id, u.name]));
      data.people = people(input.people).filter((p) => known.has(p.id)).map((p) => ({ ...p, name: known.get(p.id)! })).slice(0, 50);
    }
    await prisma.report.update({ where: { id: r.id }, data });
   
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}


/** (Editors: it opens the report to people outside the dashboard, as emails do.) Turn the read-only link on or off, and set its password and end date. */
export async function setLink(id: string, input: { on: boolean; password?: string | null; expiresDays?: number | null }): Promise<{ ok: true; token: string | null } | Fail> {
  try {
    await requireEditor();
    const { r } = await load(id, "owner");
    if (!input.on) { await prisma.report.update({ where: { id: r.id }, data: { linkToken: null, linkPassword: null, linkExpires: null, linkFrozen: undefined } }); return { ok: true, token: null }; }
    const token = r.linkToken ?? randomBytes(18).toString("base64url");
    const data: { linkToken: string; linkPassword?: string | null; linkExpires?: Date | null } = { linkToken: token };
    if (input.password !== undefined) data.linkPassword = input.password ? hash(String(input.password).slice(0, 100)) : null;
    if (input.expiresDays !== undefined) data.linkExpires = input.expiresDays ? new Date(Date.now() + Math.min(365, Math.max(1, Number(input.expiresDays))) * 86_400_000) : null;
    await prisma.report.update({ where: { id: r.id }, data });
   
    return { ok: true, token };
  } catch (e) { return fail((e as Error).message); }
}

export async function saveAsTemplate(id: string, description: string): Promise<{ ok: true; id: string } | Fail> {
  try {
    await requireOwner();
    const { r, m } = await viewable(id);
    const blocks = blocksOf(r.blocks);
    const t = await prisma.report.create({ data: { ownerId: m.viewer, ownerName: m.name === "You" ? null : m.name, name: r.name, blocks, isTemplate: true, description: clean(description, 300) || null } });
    await version(t.id, m.name, `Saved as a template from "${r.name}"`, r.name, blocks);
    touched();
    return { ok: true, id: t.id };
  } catch (e) { return fail((e as Error).message); }
}

// ------------------------------------------------------------------ emails and alerts

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i;
async function recipients(raw: unknown): Promise<string[]> {
  const u = await currentUser();
  const parts = String(raw ?? "").split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const out = parts.map((p) => (p === "me" || p === "you" ? u?.email ?? "" : p)).filter((p) => EMAIL.test(p));
  return [...new Set(out)].slice(0, 20);
}

export async function addSchedule(id: string, input: { every: string; day: number; hour: number; to: string; format: string; range: string; channels: string[] }): Promise<{ ok: true; id: string; to: string[] } | Fail> {
  try {
    await requireEditor();
    const { r, m } = await load(id, "owner");
    const to = await recipients(input.to);
    if (!to.length) return fail("Add at least one email address (sign in to use \"me\").");
    const every = ["daily", "weekly", "monthly"].includes(input.every) ? input.every : "weekly";
    const row = await prisma.reportSchedule.create({ data: {
      reportId: r.id, every, day: Math.max(1, Math.min(every === "monthly" ? 28 : 7, Math.round(input.day) || 1)), hour: Math.max(0, Math.min(23, Math.round(input.hour))),
      to, format: input.format === "csv" ? "csv" : "summary", range: ["yesterday", "7d", "14d", "30d", "mtd", "qtd", "ytd"].includes(input.range) ? input.range : "7d",
      channels: (input.channels ?? []).map(String).slice(0, 50), createdBy: m.name,
    } });
   
    return { ok: true, id: row.id, to: row.to };
  } catch (e) { return fail((e as Error).message); }
}

export async function removeSchedule(id: string, scheduleId: string): Promise<{ ok: true } | Fail> {
  try {
    await requireOwner();
    const { r } = await load(id, "owner");
    await prisma.reportSchedule.deleteMany({ where: { id: String(scheduleId), reportId: r.id } });
   
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}

export async function sendScheduleNow(id: string, scheduleId: string): Promise<{ ok: true } | Fail> {
  try {
    await requireEditor();
    const { r } = await load(id, "owner");
    const s = await prisma.reportSchedule.findFirst({ where: { id: String(scheduleId), reportId: r.id } });
    if (!s) return fail("That schedule was not found.");
    const { sendReportEmail } = await import("@/lib/reports/send");
    await sendReportEmail(s.id, { test: true });
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}

export async function addAlert(id: string, input: { metric: string; op: string; value: number; days: number; to: string; channels: string[] }): Promise<{ ok: true; id: string; to: string[] } | Fail> {
  try {
    await requireEditor();
    const { r, m } = await load(id, "owner");
    if (!METRIC.has(input.metric)) return fail("Pick a number for the alert.");
    if (!Number.isFinite(Number(input.value))) return fail("Type the value to watch for.");
    const to = await recipients(input.to);
    if (!to.length) return fail("Add at least one email address (sign in to use \"me\").");
    const row = await prisma.reportAlert.create({ data: {
      reportId: r.id, metric: input.metric, op: ["below", "above", "drop_pct"].includes(input.op) ? input.op : "below", value: Number(input.value),
      days: Math.max(1, Math.min(14, Math.round(input.days) || 1)), to, channels: (input.channels ?? []).map(String).slice(0, 50), createdBy: m.name,
    } });
   
    return { ok: true, id: row.id, to: row.to };
  } catch (e) { return fail((e as Error).message); }
}

export async function removeAlert(id: string, alertId: string): Promise<{ ok: true } | Fail> {
  try {
    await requireOwner();
    const { r } = await load(id, "owner");
    await prisma.reportAlert.deleteMany({ where: { id: String(alertId), reportId: r.id } });
   
    return { ok: true };
  } catch (e) { return fail((e as Error).message); }
}

/**
 * Put one of a report's charts on this person's Home, at the end. Home draws it live from the report, so later
 * changes to the chart show there too. Starts from the layout they see now (their own, the team's, or the standard).
 */
export async function addToHome(id: string, blockId: string): Promise<{ ok: true; already: boolean } | Fail> {
  try {
    await requireOwner();
    const { r } = await viewable(id);
    const b = blocksOf(r.blocks).find((x) => x.id === blockId);
    if (!b || b.kind !== "chart") return fail("That chart isn't on this report any more.");
    const viewer = await ensureViewerId();
    const known = new Set(CARDS.map((c) => c.key));
    const rows = await prisma.setting.findMany({ where: { key: { in: [personalLayoutKey(viewer), LAYOUT_KEY, "board_cards"] } } });
    const get = (k: string) => rows.find((x) => x.key === k)?.value;
    const board = ((get("board_cards") ?? []) as string[]).filter((k) => known.has(k));
    const now = cleanLayout(get(personalLayoutKey(viewer)), known) ?? cleanLayout(get(LAYOUT_KEY), known) ?? defaultLayout(board.length ? board : DEFAULT_STRIP);
    const layout = withNewBlocks(now);
    if (layout.blocks.some((x) => x.type === "report" && x.reportId === r.id && x.blockId === blockId)) return { ok: true, already: true };
    if (layout.blocks.length >= 80) return fail("Home is full (80 blocks). Remove something with Customize first.");
    layout.blocks.push({ id: homeBlockId("report"), type: "report", w: b.w >= 8 ? 12 : b.w <= 4 ? 4 : 6, reportId: r.id, blockId });
    const key = personalLayoutKey(viewer);
    await prisma.setting.upsert({ where: { key }, create: { key, value: layout }, update: { value: layout } });
    revalidatePath("/");
    return { ok: true, already: false };
  } catch (e) { return fail((e as Error).message); }
}
