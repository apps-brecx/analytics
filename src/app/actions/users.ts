"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireEditor } from "@/lib/connect/owner";
import { checkCode, sendCode } from "@/lib/signin";
import { personalLayoutKey } from "@/lib/home-layout";
import { SESSION_COOKIE, cleanEmail, cleanName, currentUser, safeNext, signinRequired, startSession } from "@/lib/users";

type Result = { ok: boolean; error?: string };
const fail = (error: string): Result => ({ ok: false, error });

/** Add someone to the list. They can then sign in with Google or an emailed code. */
export async function addPerson(nameIn: string, emailIn: string): Promise<Result> {
  await requireEditor();
  const name = cleanName(nameIn), email = cleanEmail(emailIn);
  if (!name) return fail("Type a name.");
  if (!email) return fail("Type a full email address.");
  const taken = await prisma.teamMember.findUnique({ where: { email } });
  if (taken) return fail(`${email} is already on the list (${taken.name}).`);
  await prisma.teamMember.create({ data: { name, email } });
  revalidatePath("/settings");
  return { ok: true };
}

export async function updatePerson(id: string, nameIn: string, emailIn: string): Promise<Result> {
  await requireEditor();
  const name = cleanName(nameIn), email = cleanEmail(emailIn);
  if (!name) return fail("Type a name.");
  if (!email) return fail("Type a full email address.");
  const taken = await prisma.teamMember.findUnique({ where: { email } });
  if (taken && taken.id !== id) return fail(`${email} is already on the list (${taken.name}).`);
  await prisma.teamMember.update({ where: { id: String(id) }, data: { name, email } });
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

// ------------------------------------------------------------- sign-in page

export async function emailMeACode(emailIn: string): Promise<Result> {
  const email = cleanEmail(emailIn);
  if (!email) return fail("Type your full email address.");
  try { await sendCode(email); } catch (e) { return fail((e as Error).message); }
  return { ok: true };
}

export async function signInWithCode(emailIn: string, code: string, next: string): Promise<Result> {
  const email = cleanEmail(emailIn);
  const id = email ? await checkCode(email, String(code ?? "")) : null;
  if (!id) return fail("That code isn't right or has expired. Check the newest email, or send a new code.");
  try { await startSession(id); } catch (e) { return fail((e as Error).message); }
  redirect(safeNext(next));
}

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
