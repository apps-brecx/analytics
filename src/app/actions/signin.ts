"use server";
import { redirect } from "next/navigation";
import { signInWithPassword, signOut } from "@/lib/connect/owner";

// Only same-site paths, so the sign-in page can't be used to bounce people elsewhere.
const safeNext = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "");
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : "/";
};

export async function signIn(fd: FormData) {
  const next = safeNext(fd.get("next"));
  const ok = await signInWithPassword(String(fd.get("password") ?? ""));
  redirect(ok ? next : `/signin?err=1&next=${encodeURIComponent(next)}`);
}

export async function signOutAction() {
  await signOut();
  redirect("/signin?out=1");
}
