import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = new Map<string, unknown>();
vi.mock("../db", () => ({ prisma: { setting: {
  findUnique: async ({ where }: { where: { key: string } }) => (rows.has(where.key) ? { value: rows.get(where.key) } : null),
  findUniqueOrThrow: async ({ where }: { where: { key: string } }) => ({ value: rows.get(where.key) }),
  createMany: async ({ data }: { data: { key: string; value: unknown }[] }) => { for (const d of data) if (!rows.has(d.key)) rows.set(d.key, d.value); },
} } }));

beforeEach(() => { rows.clear(); vi.resetModules(); });

describe("signing reads of Inventory Hub", () => {
  it("signs the exact address, checkable with the published key", async () => {
    const { signWith, signedText } = await import("./hub-sign");
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const path = "/api/ppc/order-cogs?from=2026-12-24&to=2026-12-29";
    const h = signWith(privateKey, `https://inventory.brecx.com${path}`, 1_798_600_000_000);
    const ok = (p: string) => verify(null, Buffer.from(signedText(p, h["x-analytics-time"])), publicKey, Buffer.from(h["x-analytics-signature"], "base64url"));
    expect(ok(path)).toBe(true);
    expect(ok("/api/ppc/order-cogs?from=2020-01-01&to=2026-12-29")).toBe(false);
  });
  it("makes one key, keeps it sealed, publishes only the public half, and still has it after a restart", async () => {
    const first = await (await import("./hub-sign")).hubPublicKey();
    expect(first.d).toBeUndefined();
    expect(createPublicKey({ key: first, format: "jwk" }).asymmetricKeyType).toBe("ed25519");
    expect(String(rows.get("hub_signing_key"))).toMatch(/^v1\./);
    vi.resetModules();
    expect(await (await import("./hub-sign")).hubPublicKey()).toEqual(first);
  });
});
