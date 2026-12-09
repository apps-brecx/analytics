"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { disconnect, getConn, saveConn, type Secrets } from "@/lib/connect/store";
import { joinWithCode, requireOwner } from "@/lib/connect/owner";
import { check, provider, refreshAccounts, type ProviderId } from "@/lib/connect/providers";

const done = (id: string, q: string) => redirect(`/connections?${q}#${id}`);
const err = (id: string, e: unknown) => done(id, `err=${encodeURIComponent((e as Error).message.slice(0, 300))}`);

/** Save the one-time app setup (OAuth platforms) or the key (key-only platforms). Blank secret boxes keep what is saved. */
export async function saveSetup(fd: FormData) {
  const id = String(fd.get("provider"));
  const p = provider(id);
  if (!p) return;
  try {
    await requireOwner();
    const secrets: Secrets = {};
    for (const f of p.fields) {
      const v = String(fd.get(f.key) ?? "").trim();
      if (v) secrets[f.key] = f.key === "loginCustomerId" ? v.replace(/-/g, "") : v;
      else if (f.optional && fd.get(`clear_${f.key}`)) secrets[f.key] = "";
    }
    await saveConn(id, { secrets });
    const c = await getConn(id);
    if (!p.oauth) await check(p.id);
    else if (id === "shopify" && !c.secrets.accessToken && c.secrets.clientId && c.secrets.clientSecret) await check("shopify"); // client-credentials works once the app is installed
    else if (id === "google" && c.secrets.refreshToken) await refreshAccounts("google");
  } catch (e) { err(id, e); }
  revalidatePath("/connections");
  done(id, `saved=${id}`);
}

export async function chooseAccounts(fd: FormData) {
  const id = String(fd.get("provider"));
  try {
    await requireOwner();
    const c = await getConn(id);
    const known = new Set((c.meta.accounts ?? []).map((a) => a.id));
    const selected = fd.getAll("account").map(String).filter((a) => known.has(a));
    await saveConn(id, { meta: { selected } });
  } catch (e) { err(id, e); }
  revalidatePath("/connections");
  done(id, `saved=${id}`);
}

export async function runCheck(fd: FormData) {
  const id = String(fd.get("provider")) as ProviderId;
  try { await requireOwner(); await check(id); } catch (e) { err(id, e); }
  revalidatePath("/connections");
  done(id, `checked=${id}`);
}

export async function disconnectProvider(fd: FormData) {
  const id = String(fd.get("provider"));
  const p = provider(id);
  if (!p) return;
  try { await requireOwner(); await disconnect(id, p.keep); } catch (e) { err(id, e); }
  revalidatePath("/connections");
  done(id, `disconnected=${id}`);
}

export async function joinOwner(fd: FormData) {
  const ok = await joinWithCode(String(fd.get("code") ?? ""));
  revalidatePath("/connections");
  redirect(ok ? "/connections?joined=1" : `/connections?err=${encodeURIComponent("That owner code is not right.")}`);
}
