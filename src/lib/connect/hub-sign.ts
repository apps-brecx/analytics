// How Inventory Hub knows a request is from this dashboard, without a key anyone has to copy between the two apps.
// The dashboard makes its own Ed25519 key pair once, keeps the private half sealed in its database, and signs every
// read with it. The hub checks the signature against the public half at /api/hub-key (its lib/ppc-signed.ts).
// A move of either app therefore can't break the link, which is what happened on 2026-12-23.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type JsonWebKey, type KeyObject } from "node:crypto";
import { prisma } from "../db";
import { open, seal } from "./crypto";

const SETTING = "hub_signing_key";
let kept: KeyObject | null = null;

async function privateKey(): Promise<KeyObject> {
  if (kept) return kept;
  let row = await prisma.setting.findUnique({ where: { key: SETTING } });
  if (!row) {
    const pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    // The site and the hourly job can both be first: whichever saves first wins, and both read that one back.
    await prisma.setting.createMany({ data: [{ key: SETTING, value: seal(pem) }], skipDuplicates: true });
    row = await prisma.setting.findUniqueOrThrow({ where: { key: SETTING } });
  }
  return (kept = createPrivateKey(open(String(row.value))));
}

/** The public half, safe to show anyone. */
export async function hubPublicKey(): Promise<JsonWebKey> {
  return createPublicKey(await privateKey()).export({ format: "jwk" });
}

/** The exact text that is signed: the hub builds the same one from the request it gets. */
export const signedText = (pathAndQuery: string, time: string) => `inventory-hub\nGET\n${pathAndQuery}\n${time}`;

export function signWith(key: KeyObject, url: string, now = Date.now()): Record<string, string> {
  const u = new URL(url), time = String(now);
  return { "x-analytics-time": time, "x-analytics-signature": sign(null, Buffer.from(signedText(u.pathname + u.search, time)), key).toString("base64url") };
}

/** One GET to the hub: signed, and with the saved key too while there is one. */
export async function hubGet(creds: { url: string; apiKey: string }, path: string): Promise<Response> {
  const url = `${creds.url}${path}`;
  return fetch(url, { headers: { ...signWith(await privateKey(), url), ...(creds.apiKey ? { "x-api-key": creds.apiKey } : {}) } });
}
