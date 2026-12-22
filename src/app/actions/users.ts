"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireEditor } from "@/lib/connect/owner";
import { personalLayoutKey } from "@/lib/home-layout";
import { SESSION_COOKIE, cleanName, currentUser, signinRequired } from "@/lib/users";

type Result = { ok: boolean; error?: string };
const fail = (error: string): Result => ({ ok: false, error });

/** The name shown here. Their email and level come from their Brecx account. */
export async function renamePerson(id: string, nameIn: string): Promise<Result> {
  await requireEditor();
  const name = cleanName(nameIn);
  if (!name) return fail("Type a name.");
  await prisma.teamMember.update({ where: { id: String(id) }, data: { name } });
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Remove a person and their saved dates and home screen. Their browsers are signed out. */
export async function removePerson(id: string): Promise<Result> {
  await requireEditor();
  id = String(id);
  const me = await currentUser();
  if (me?.id === id && (await signinRequired())) return fail("You can't remove yourself while sign-in is required. Turn it off first, or ask someone else.");
  await prisma.$transaction([
    prisma.setting.deleteMany({ where: { OR: [{ key: { startsWith: `user:${id}:` } }, { key: personalLayoutKey(id) }] } }),
    prisma.teamMember.deleteMany({ where: { id } }),
  ]);
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Turn "Require sign-in" on or off. Turning it on only works from a signed-in browser, so it can't lock you out. */
export async function setSigninRequired(on: boolean): Promise<Result> {
  await requireEditor();
  if (on && !(await currentUser())) return fail("Sign in on this browser first, so turning this on can't lock you out.");
  await prisma.setting.upsert({ where: { key: "signin_required" }, create: { key: "signin_required", value: on }, update: { value: on } });
  revalidatePath("/", "layout");
  return { ok: true };
}

// ------------------------------------------------------------- signing out

export async function signOut() {
  cookies().delete(SESSION_COOKIE);
  redirect("/signin?out=1");
}

/** Signs this person out on every browser and phone (e.g. a lost laptop). */
export async function signOutEverywhere() {
  const me = await currentUser();
  if (me) await prisma.teamMember.update({ where: { id: me.id }, data: { signOutAt: new Date() } });
  cookies().delete(SESSION_COOKIE);
  redirect("/signin?out=1");
}
