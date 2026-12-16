"use server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { requireOwner } from "@/lib/connect/owner";
import { NAV_MAIN, NAV_SETUP } from "@/components/Shell";
import { MENU_COOKIE, SavedMenuSchema, isStandard, myMenu, sideMenuKey, toSaved } from "@/lib/side-menu";
import { ensureViewerId, viewerId } from "@/lib/viewer";

type Result = { ok: true } | { ok: false; error: string };

/** Save this person's own side menu (order, hidden pages, names). Saving the standard menu just forgets the saved one. */
export async function saveSideMenu(raw: unknown): Promise<Result> {
  await requireOwner();
  const p = SavedMenuSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: "That menu could not be read, so nothing was saved." };
  // Read back through myMenu so unknown pages are dropped and names are tidied, then store only what differs.
  const menu = myMenu(NAV_MAIN, NAV_SETUP, p.data);
  const me = await ensureViewerId();
  const key = sideMenuKey(me);
  if (isStandard(menu, NAV_MAIN, NAV_SETUP)) {
    await prisma.setting.deleteMany({ where: { key } });
    cookies().delete(MENU_COOKIE);
  } else {
    const value = toSaved(menu);
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
    // A copy in this browser, so the menu drawn while a page loads (no database read there) is already yours.
    cookies().set(MENU_COOKIE, JSON.stringify(value), { maxAge: 60 * 60 * 24 * 400, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  }
  return { ok: true };
}

/** Back to the standard menu. */
export async function resetSideMenu(): Promise<Result> {
  await requireOwner();
  const me = await viewerId();
  if (me) await prisma.setting.deleteMany({ where: { key: sideMenuKey(me) } });
  cookies().delete(MENU_COOKIE);
  return { ok: true };
}
