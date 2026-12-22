"use server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { requireOwner } from "@/lib/connect/owner";
import { MENU_PAGES, NAV_MENU } from "@/components/Shell";
import { MENU_COOKIE, SavedMenuSchema, isStandard, myMenu, sideMenuKey, toSaved } from "@/lib/side-menu";
import { MAX_STARS, STARS_COOKIE, StarSchema, arranged, readStars, starsKey, type Star } from "@/lib/stars";
import { alertsSeenKey } from "@/lib/worth";
import { ensureViewerId, viewerId } from "@/lib/viewer";

type Result = { ok: true } | { ok: false; error: string };

/** Save this person's own side menu (order, hidden pages, names). Saving the standard menu just forgets the saved one. */
export async function saveSideMenu(raw: unknown): Promise<Result> {
  await requireOwner();
  const p = SavedMenuSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: "That menu could not be read, so nothing was saved." };
  // Read back through myMenu so unknown pages are dropped and names are tidied, then store only what differs.
  const menu = myMenu(NAV_MENU, p.data);
  const me = await ensureViewerId();
  const key = sideMenuKey(me);
  if (isStandard(menu, NAV_MENU)) {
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

/** Star a page for this person, or take its star off. Answers with the list as saved. */
export async function setStar(raw: unknown, on: boolean): Promise<{ ok: true; stars: Star[] } | { ok: false; error: string }> {
  await requireOwner();
  const p = StarSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: "This page can't be starred." };
  const me = await ensureViewerId();
  const key = starsKey(me);
  const rest = readStars((await prisma.setting.findUnique({ where: { key } }))?.value).filter((x) => x.href !== p.data.href);
  if (on && rest.length >= MAX_STARS) return { ok: false, error: `You can star up to ${MAX_STARS} pages. Take one off first.` };
  const stars = on ? [...rest, p.data] : rest;
  await keepStars(key, stars);
  return { ok: true, stars };
}

/** The order and the pages of this person's Starred list, as left in Edit menu. Pages that weren't starred are ignored. */
export async function arrangeStars(raw: unknown): Promise<{ ok: true; stars: Star[] } | { ok: false; error: string }> {
  await requireOwner();
  const key = starsKey(await ensureViewerId());
  const stars = arranged(readStars((await prisma.setting.findUnique({ where: { key } }))?.value), raw);
  if (!stars) return { ok: false, error: "The starred pages could not be read, so nothing was saved." };
  await keepStars(key, stars);
  return { ok: true, stars };
}

async function keepStars(key: string, stars: Star[]) {
  if (stars.length) await prisma.setting.upsert({ where: { key }, create: { key, value: stars }, update: { value: stars } });
  else await prisma.setting.deleteMany({ where: { key } });
  // Menu pages only: names of customers and orders stay out of the cookie.
  cookies().set(STARS_COOKIE, JSON.stringify(stars.filter((x) => MENU_PAGES.includes(x.href))), { maxAge: 60 * 60 * 24 * 400, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
}

/** This person opened Home, so the alerts there are no longer new to them. */
export async function sawAlerts(): Promise<void> {
  await requireOwner();
  const key = alertsSeenKey(await ensureViewerId()), value = new Date().toISOString();
  await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}
