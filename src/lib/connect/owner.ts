// The dashboard has no login (v1). To stop anyone with the link from swapping
// the store's ad accounts or keys, the first browser that saves a connection
// becomes the owner (a long-lived cookie). Other devices join with the owner
// code shown on the Connections page.
import { cookies } from "next/headers";
import { prisma } from "../db";
import { open, seal, sha256, token } from "./crypto";

const COOKIE = "sa_owner";
const KEY = "connections_owner";
type Owner = { hash: string; sealed: string; at: string };

async function read(): Promise<Owner | null> {
  const s = await prisma.setting.findUnique({ where: { key: KEY } });
  return (s?.value as Owner) ?? null;
}

function setCookie(v: string) {
  cookies().set(COOKIE, v, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 * 5 });
}

export async function ownerState() {
  const o = await read();
  const c = cookies().get(COOKIE)?.value;
  const isOwner = !o || (Boolean(c) && sha256(c!) === o.hash);
  return { claimed: Boolean(o), isOwner, code: o && isOwner ? open(o.sealed) : null };
}

/** Throws unless this browser may change connections; claims ownership on first use. */
export async function requireOwner() {
  const o = await read();
  if (!o) {
    const t = token(18);
    const value: Owner = { hash: sha256(t), sealed: seal(t), at: new Date().toISOString() };
    await prisma.setting.create({ data: { key: KEY, value } });
    setCookie(t);
    return;
  }
  const c = cookies().get(COOKIE)?.value;
  if (!c || sha256(c) !== o.hash) throw new Error("Only the owner's browser can change connections. Enter the owner code first.");
}

export async function joinWithCode(code: string) {
  const o = await read();
  if (!o || sha256(code.trim()) !== o.hash) return false;
  setCookie(code.trim());
  return true;
}
