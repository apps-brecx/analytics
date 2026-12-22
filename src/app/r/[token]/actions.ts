"use server";
// The password box on a shared report link: a right password sets a cookie for this link only.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { checkLinkPassword, linkCookie, linkPass } from "@/lib/reports/link";

const tries = new Map<string, { n: number; at: number }>();

export async function unlockLink(form: FormData) {
  const token = String(form.get("token") ?? ""), pw = String(form.get("pw") ?? "").slice(0, 200);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) redirect("/r/x");
  const t = tries.get(token);
  if (t && Date.now() - t.at < 10 * 60_000 && t.n >= 10) redirect(`/r/${token}?wrong=wait`);
  const r = await prisma.report.findFirst({ where: { linkToken: token, deletedAt: null }, select: { linkPassword: true } });
  if (!r?.linkPassword) redirect(`/r/${token}`);
  if (!checkLinkPassword(r.linkPassword, pw)) {
    tries.set(token, { n: (t && Date.now() - t.at < 10 * 60_000 ? t.n : 0) + 1, at: Date.now() });
    redirect(`/r/${token}?wrong=1`);
  }
  tries.delete(token);
  cookies().set(linkCookie(token), linkPass(token, r.linkPassword), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: `/r/${token}`, maxAge: 60 * 60 * 24 * 30 });
  redirect(`/r/${token}`);
}
