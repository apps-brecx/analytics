// People who use the dashboard, how they sign in, and their personal settings.
//
// Sign-in: "Continue with Google", or type your email and get a 6-digit code. No passwords.
// Only people on the list (Settings > People) can sign in. A browser stays signed in for 400 days.
//
// Nobody can be locked out by accident:
// - Sign-in is only REQUIRED once someone flips "Require sign-in" in Settings, and that switch
//   can only be turned on from a browser that is already signed in.
// - Until then the dashboard is open exactly as before; signing in just adds your own settings.
// - Emergency switch: set SIGNIN_OFF=1 on the Render web service and the dashboard opens up again.
//
// The Brecx account (lib/brecx.ts), once it is set up: "Continue with your Brecx account". Whoever signs in that way
// is let in, and at what level, by the Brecx Team page; from then on the older ways don't work for them, so someone
// removed there can't come back through here. SIGNIN_OFF=1 stays the emergency switch.
//
// Personal settings live in the Setting table:
// - "user:<id>:dates"  the date range and comparison the person picked last (any browser)
// - "home_layout:<id>" the person's Summary layout (written by the home-screen code)
// Dates are also kept per browser in the cookie sa_d_<id> (sa_d__ when nobody is signed in),
// so the same person can keep different dates on their laptop and their phone.
import * as React from "react";
import { cookies } from "next/headers";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "./db";
import { brecxEnabled, brecxLevel, type BrecxPerson, type BrecxRole } from "./brecx";
import { cleanDates } from "./remembered-dates";
import { personalLayoutKey } from "./home-layout";

// React's per-request memo (exists in Next's server build; plain pass-through elsewhere, e.g. tests).
const cache: <T extends (...a: never[]) => unknown>(f: T) => T = (React as unknown as { cache?: <T>(f: T) => T }).cache ?? ((f) => f);

export const SESSION_COOKIE = "sa_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 400; // the longest browsers allow

export type TeamMember = { id: string; name: string; email: string; /** Set by Brecx; null for people who sign in the older way, who can do everything. */ role: BrecxRole | null };

// ------------------------------------------------------------- sessions

function key(): Buffer {
  const s = process.env.CONNECTIONS_SECRET || (process.env.NODE_ENV === "production" ? "" : "dev-only-connections-secret");
  if (!s) throw new Error("CONNECTIONS_SECRET is not set");
  return createHash("sha256").update(`signin-v1:${s}`).digest();
}
const mac = (body: string) => createHmac("sha256", key()).update(body).digest("base64url");

/** Cookie value: <userId>.<issued ms>.<signature>, with the Brecx sign-in's id before the signature when it came from there. */
export function sessionValue(userId: string, issued = Date.now(), sid?: string): string {
  const body = `${userId}.${issued}${sid ? `.${sid}` : ""}`;
  return `${body}.${mac(body)}`;
}

export function readSession(v: string | undefined | null): { userId: string; issued: number; sid: string | null } | null {
  if (!v) return null;
  const parts = v.split(".");
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [userId, issuedS] = parts;
  const sig = parts[parts.length - 1], sid = parts.length === 4 ? parts[2] : null;
  const want = mac(parts.slice(0, -1).join("."));
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  const issued = Number(issuedS);
  if (!Number.isFinite(issued) || Date.now() - issued > SESSION_MAX_AGE * 1000) return null;
  return { userId, issued, sid };
}

export const sessionCookieOpts = () => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: SESSION_MAX_AGE });

/** The signed-in person on this browser, or null. */
export const currentUser = cache(async (): Promise<TeamMember | null> => {
  let s: ReturnType<typeof readSession> = null;
  try { s = readSession(cookies().get(SESSION_COOKIE)?.value); } catch { return null; } // not inside a request
  if (!s) return null;
  const u = await prisma.teamMember.findUnique({ where: { id: s.userId } });
  if (!u) return null; // removed from the list
  if (u.signOutAt && s.issued < u.signOutAt.getTime()) return null; // "sign out everywhere"
  const role = await levelOf(u, s.sid);
  if (role === "none") return null;
  if (!u.lastSeenAt || Date.now() - u.lastSeenAt.getTime() > 60 * 60 * 1000) {
    prisma.teamMember.update({ where: { id: u.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  }
  return { id: u.id, name: u.name, email: u.email, role };
});

type Linked = { id: string; brecxId: string | null; brecxRole: string | null; brecxCheckedAt: Date | null };

/** The person's level: Brecx's word for whoever signs in there ("none": not any more), null for everyone else. */
async function levelOf(u: Linked, sid: string | null): Promise<BrecxRole | null | "none"> {
  if (!brecxEnabled()) return sid ? "none" : null; // switched off again: back to the older ways, for everyone
  if (!u.brecxId) return sid ? "none" : null;
  if (!sid) return "none"; // signed in the older way before Brecx had them
  const { role, fresh } = await brecxLevel(u.brecxId, sid, { role: u.brecxRole, at: u.brecxCheckedAt });
  // Saved for when Brecx can't be reached; every 10 minutes is enough unless it changed.
  if (fresh && role && (role !== u.brecxRole || !u.brecxCheckedAt || Date.now() - u.brecxCheckedAt.getTime() > 10 * 60_000)) {
    await prisma.teamMember.update({ where: { id: u.id }, data: { brecxRole: role, brecxCheckedAt: new Date() } }).catch(() => {});
  }
  if (fresh && !role && u.brecxCheckedAt) await prisma.teamMember.update({ where: { id: u.id }, data: { brecxCheckedAt: null } }).catch(() => {});
  return role ?? "none";
}

/** True when the dashboard asks people to sign in before showing anything. */
export const signinRequired = cache(async (): Promise<boolean> => {
  if (process.env.SIGNIN_OFF === "1") return false; // emergency switch on Render
  const s = await prisma.setting.findUnique({ where: { key: "signin_required" } });
  return s?.value === true;
});

/** May this browser see the dashboard? Everyone, unless sign-in is required. */
export async function canView(): Promise<boolean> {
  return !(await signinRequired()) || Boolean(await currentUser());
}

export const listUsers = cache(async () => prisma.teamMember.findMany({ orderBy: { name: "asc" } }));

export function cleanName(v: unknown): string {
  return String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
}
export function cleanEmail(v: unknown): string {
  const e = String(v ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 120 ? e : "";
}
export function initials(name: string): string {
  const w = name.split(" ").filter(Boolean);
  return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
}

/** Only same-site paths, so sign-in can't be used to bounce people elsewhere. */
export function safeNext(v: unknown): string {
  const s = String(v ?? "");
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : "/";
}

// ------------------------------------------------------------- remembered dates

/** Cookie name for one person's dates on this browser ("_" when nobody is signed in). */
export { cleanDates };

export function datesCookie(userId: string | null) {
  return `sa_d_${userId ?? "_"}`;
}

/** The dates to use when the address has none: this browser's for this person, else the person's last dates anywhere. */
export async function savedDates(): Promise<Record<string, string> | null> {
  let raw = "";
  try {
    const me = await currentUser();
    raw = cookies().get(datesCookie(me?.id ?? null))?.value ?? "";
    if (!raw && me) {
      const s = await prisma.setting.findUnique({ where: { key: `user:${me.id}:dates` } });
      raw = typeof s?.value === "string" ? s.value : "";
    }
  } catch { return null; } // not inside a request
  const clean = raw ? cleanDates(Object.fromEntries(new URLSearchParams(raw))) : "";
  return clean ? Object.fromEntries(new URLSearchParams(clean)) : null;
}

// ------------------------------------------------------------- signing in

/** Keep this browser signed in as the person (400 days). Not for someone who has moved to their Brecx account. */
export async function startSession(userId: string) {
  if (brecxEnabled()) {
    const u = await prisma.teamMember.findUnique({ where: { id: userId }, select: { brecxId: true } });
    if (u?.brecxId) throw new Error("Use Continue with Google or your Brecx account at the top.");
  }
  cookies().set(SESSION_COOKIE, sessionValue(userId), sessionCookieOpts());
  await prisma.teamMember.update({ where: { id: userId }, data: { lastSeenAt: new Date() } });
  await adoptBrowserLayout(userId);
}

/** Someone Brecx let in. Their place on the list is found by their Brecx account, else (the first time) by email, else made. */
export async function startBrecxSession(p: BrecxPerson) {
  const now = { brecxRole: p.role, brecxCheckedAt: new Date(), lastSeenAt: new Date() };
  let u = await prisma.teamMember.findUnique({ where: { brecxId: p.sub } });
  if (!u) {
    const byEmail = await prisma.teamMember.findUnique({ where: { email: p.email } });
    if (byEmail?.brecxId) throw new Error(`${p.email} is connected to another Brecx account here. Remove them in Settings > People, then sign in again.`);
    u = byEmail ?? (await prisma.teamMember.create({ data: { name: cleanName(p.name) || p.email, email: p.email } }));
  }
  await prisma.teamMember.update({ where: { id: u.id }, data: { ...now, brecxId: p.sub } });
  cookies().set(SESSION_COOKIE, sessionValue(u.id, Date.now(), p.sid), sessionCookieOpts());
  await adoptBrowserLayout(u.id);
}

// If this browser had a home screen saved before signing in, and the person has none yet, it becomes theirs.
// Key format comes from the home-screen code (personalLayoutKey: "home_layout:b_<sa_viewer>" per browser, "home_layout:<userId>" per person).
async function adoptBrowserLayout(userId: string) {
  const viewer = cookies().get("sa_viewer")?.value;
  if (!viewer || !/^[\w-]{6,64}$/.test(viewer)) return;
  const [mine, browser] = await Promise.all([
    prisma.setting.findUnique({ where: { key: personalLayoutKey(userId) } }),
    prisma.setting.findUnique({ where: { key: personalLayoutKey(`b_${viewer}`) } }),
  ]);
  if (!mine && browser) await prisma.setting.create({ data: { key: personalLayoutKey(userId), value: browser.value as object } }).catch(() => {});
}
