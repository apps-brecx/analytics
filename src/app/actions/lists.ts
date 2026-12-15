"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireOwner } from "@/lib/connect/owner";
import { currentUser } from "@/lib/users";
import { ensureViewerId, viewerId } from "@/lib/viewer";
import { KIND, MAX_ITEMS, cleanIds, cleanListName, existingIds, isKind, kindWord, visibleLists, type ListKind } from "@/lib/lists";

type Fail = { ok: false; error: string };
export type PickerList = { id: string; name: string; count: number; shared: boolean; mine: boolean; ownerName: string | null };

/** The lists of one kind this person can add to (their own; shared lists of others are read-only), for the Add to list menu. */
export async function listsForPicker(kind: string): Promise<{ ok: true; lists: PickerList[] } | Fail> {
  await requireOwner();
  if (!isKind(kind)) return { ok: false, error: "Unknown kind of list." };
  const me = await viewerId();
  const lists = (await visibleLists(me, kind)).filter((l) => l.mine);
  return { ok: true, lists: lists.map(({ id, name, count, shared, mine, ownerName }) => ({ id, name, count, shared, mine, ownerName })) };
}

/**
 * Add records to a list. Pass a list id, or a name to make a new list. Records already on the list are skipped,
 * and ids that are not real records of the list's kind are ignored.
 */
export async function addToList(input: { listId?: string; newName?: string; kind: string; ids: unknown }): Promise<{ ok: true; listId: string; name: string; added: number; total: number } | Fail> {
  await requireOwner();
  const { kind } = input;
  if (!isKind(kind)) return { ok: false, error: "Unknown kind of list." };
  const ids = await existingIds(kind, cleanIds(input.ids));
  if (!ids.length) return { ok: false, error: `Nothing to add: those ${KIND[kind].many} were not found.` };
  const me = await ensureViewerId();
  let list: { id: string; name: string; kind: string; ownerId: string } | null;
  if (input.listId) {
    list = await prisma.savedList.findUnique({ where: { id: String(input.listId) } });
    if (!list || list.ownerId !== me) return { ok: false, error: "That list was not found, or it is someone else's." };
    if (list.kind !== kind) return { ok: false, error: `That list holds ${KIND[list.kind as ListKind]?.many ?? "other things"}, not ${KIND[kind].many}.` };
  } else {
    const name = cleanListName(input.newName);
    if (!name) return { ok: false, error: "Give the new list a name." };
    const who = await currentUser();
    list = await prisma.savedList.create({ data: { name, kind, ownerId: me, ownerName: who?.name ?? null } });
  }
  const have = await prisma.savedListItem.count({ where: { listId: list.id } });
  const room = Math.max(0, MAX_ITEMS - have);
  const res = await prisma.savedListItem.createMany({ data: ids.slice(0, room).map((refId) => ({ listId: list!.id, refId })), skipDuplicates: true });
  await prisma.savedList.update({ where: { id: list.id }, data: { updatedAt: new Date() } });
  revalidatePath("/lists");
  revalidatePath(`/lists/${list.id}`);
  if (!res.count && room === 0) return { ok: false, error: `“${list.name}” is full (${kindWord(kind, MAX_ITEMS)}).` };
  return { ok: true, listId: list.id, name: list.name, added: res.count, total: have + res.count };
}

async function myList(id: string) {
  await requireOwner();
  const me = await viewerId();
  const list = /^[a-z0-9]{8,40}$/i.test(id) ? await prisma.savedList.findUnique({ where: { id } }) : null;
  if (!list || !me || list.ownerId !== me) throw new Error("Only the person who made this list can change it.");
  return list;
}

/** Take one record off a list (form button on the list page). */
export async function removeFromList(form: FormData) {
  const list = await myList(String(form.get("list") ?? ""));
  await prisma.savedListItem.deleteMany({ where: { listId: list.id, refId: String(form.get("ref") ?? "") } });
  await prisma.savedList.update({ where: { id: list.id }, data: { updatedAt: new Date() } });
  revalidatePath(`/lists/${list.id}`);
}

export async function renameList(form: FormData) {
  const list = await myList(String(form.get("list") ?? ""));
  const name = cleanListName(form.get("name"));
  if (name) await prisma.savedList.update({ where: { id: list.id }, data: { name } });
  revalidatePath(`/lists/${list.id}`);
  revalidatePath("/lists");
}

/** Share with everyone who can open the dashboard, or make private again. */
export async function setListShared(form: FormData) {
  const list = await myList(String(form.get("list") ?? ""));
  await prisma.savedList.update({ where: { id: list.id }, data: { shared: form.get("shared") === "1" } });
  revalidatePath(`/lists/${list.id}`);
  revalidatePath("/lists");
}

export async function deleteList(form: FormData): Promise<void> {
  const list = await myList(String(form.get("list") ?? ""));
  await prisma.savedList.delete({ where: { id: list.id } });
  revalidatePath("/lists");
  redirect("/lists");
}
