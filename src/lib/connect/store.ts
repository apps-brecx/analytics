// Read and write a platform's connection. Values saved on the Connections page
// win; environment variables (the old copy-paste setup) are the fallback.
import { prisma } from "../db";
import { open, seal } from "./crypto";

export type Secrets = Record<string, string>;
export type Meta = {
  connectedAt?: string;
  expiresAt?: string | null;
  who?: string | null;                       // account / shop / user name shown on the card
  accounts?: { id: string; name: string }[]; // ad accounts the sign-in can see
  selected?: string[];                       // the ones to sync
  check?: { ok: boolean; at: string; message: string };
  [k: string]: unknown;
};
export type Conn = { secrets: Secrets; meta: Meta; saved: boolean };

export async function getConn(provider: string): Promise<Conn> {
  const row = await prisma.connection.findUnique({ where: { provider } });
  let secrets: Secrets = {};
  if (row?.secret) {
    try { secrets = JSON.parse(open(row.secret)); } catch { secrets = {}; }
  }
  return { secrets, meta: (row?.meta as Meta) ?? {}, saved: Boolean(row) };
}

/** Merge into the stored connection. A secret set to "" is removed. */
export async function saveConn(provider: string, patch: { secrets?: Secrets; meta?: Partial<Meta> }) {
  const cur = await getConn(provider);
  const secrets = { ...cur.secrets };
  for (const [k, v] of Object.entries(patch.secrets ?? {})) { if (v === "") delete secrets[k]; else secrets[k] = v; }
  const meta = { ...cur.meta, ...(patch.meta ?? {}) } as object;
  const sealed = Object.keys(secrets).length ? seal(JSON.stringify(secrets)) : null;
  await prisma.connection.upsert({ where: { provider }, create: { provider, secret: sealed, meta }, update: { secret: sealed, meta } });
}

/** Drop the sign-in but keep the app setup (client id/secret) so Connect works again. */
export async function disconnect(provider: string, keep: string[]) {
  const cur = await getConn(provider);
  const secrets: Secrets = {};
  for (const k of keep) if (cur.secrets[k]) secrets[k] = cur.secrets[k];
  const meta = {} as object;
  await prisma.connection.upsert({ where: { provider }, create: { provider, secret: null, meta }, update: { secret: Object.keys(secrets).length ? seal(JSON.stringify(secrets)) : null, meta } });
}

export const env = (k: string) => process.env[k] || "";
export const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
