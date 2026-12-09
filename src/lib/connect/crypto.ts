// AES-256-GCM for stored platform tokens. The key comes from CONNECTIONS_SECRET
// (Render generates it). Format: v1.<iv>.<tag>.<ciphertext>, all base64url.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function key(): Buffer {
  const s = process.env.CONNECTIONS_SECRET;
  if (!s) {
    if (process.env.NODE_ENV === "production") throw new Error("CONNECTIONS_SECRET is not set");
    return createHash("sha256").update("dev-only-connections-secret").digest();
  }
  return createHash("sha256").update(s).digest();
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function open(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("Bad sealed value");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const token = (bytes = 24) => randomBytes(bytes).toString("base64url");
