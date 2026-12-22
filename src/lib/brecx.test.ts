import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The signed-in person, as the pages see them: cookies and the people list are stand-ins, so is Brecx.
const jar = vi.hoisted(() => new Map<string, string>());
const rows = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("next/headers", () => ({ cookies: () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined), set: (k: string, v: string) => jar.set(k, v), delete: (k: string) => jar.delete(k) }) }));
vi.mock("./db", () => {
  const find = (where: Record<string, unknown>) => rows.find((r) => Object.entries(where).every(([k, v]) => r[k] === v)) ?? null;
  return { prisma: {
    teamMember: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) => { const r = find(where); return r && { ...r }; },
      update: async ({ where, data }: { where: Record<string, unknown>; data: object }) => Object.assign(find(where)!, data),
      create: async ({ data }: { data: object }) => { const r = { id: `new${rows.length}`, brecxId: null, brecxRole: null, brecxCheckedAt: null, signOutAt: null, lastSeenAt: null, ...data }; rows.push(r); return { ...r }; },
    },
    setting: { findUnique: async ({ where }: { where: { key: string } }) => (where.key === "signin_required" ? { value: true } : null) },
  } };
});

import { brecxFinish, brecxStart, forgetBrecxAnswers, GRACE, readKept } from "./brecx";
import { createHmac, createHash } from "node:crypto";
import { currentUser, SESSION_COOKIE, startBrecxSession } from "./users";
import { ownerState, requireEditor, requireOwner } from "./connect/owner";

const person = { sub: "b-1", sid: "11111111-2222-3333-4444-555555555555", email: "ann@syruvia.com", name: "Ann", role: "viewer" as const };
const member = (o: object = {}) => ({ id: "m1", name: "Ann L", email: "ann@syruvia.com", brecxId: null, brecxRole: null, brecxCheckedAt: null, signOutAt: null, lastSeenAt: new Date(), ...o });
let answer: () => Response;
const brecx = vi.fn(async () => answer());
const says = (o: object) => { answer = () => Response.json(o); };
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("BRECX_AUTH_URL", "https://auth.test"); vi.stubEnv("BRECX_CLIENT_ID", "analytics"); vi.stubEnv("BRECX_CLIENT_SECRET", "s3cret");
  vi.stubGlobal("fetch", brecx); vi.spyOn(console, "error").mockImplementation(() => {});
  brecx.mockClear(); jar.clear(); rows.length = 0; forgetBrecxAnswers(); says({ active: true, role: "viewer" });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("signed in with Brecx", () => {
  it("finds the person by email once, then by their Brecx account", async () => {
    rows.push(member());
    await startBrecxSession(person);
    expect(rows).toHaveLength(1);
    expect(await currentUser()).toEqual({ id: "m1", name: "Ann L", email: "ann@syruvia.com", role: "viewer" });
    rows[0].email = "changed@syruvia.com";
    await startBrecxSession(person);
    expect(rows).toHaveLength(1);
  });
  it("makes a person Brecx let in, and refuses an email held by another Brecx account", async () => {
    await startBrecxSession(person);
    expect((await currentUser())?.name).toBe("Ann");
    await expect(startBrecxSession({ ...person, sub: "b-2" })).rejects.toThrow(/another Brecx account/);
  });
  it("asks Brecx once a minute, and closes when access is gone", async () => {
    await startBrecxSession(person);
    await currentUser(); await currentUser();
    expect(brecx).toHaveBeenCalledTimes(1);
    says({ active: false });
    expect(await currentUser()).not.toBeNull();
    later(61_000);
    expect(await currentUser()).toBeNull();
    await expect(requireOwner()).rejects.toThrow(/Sign in/);
  });
  it("keeps going for 12 hours when Brecx can't be reached, also after a restart, and no longer", async () => {
    await startBrecxSession(person);
    await currentUser();
    answer = () => { throw new Error("down"); };
    later(GRACE - 60_000);
    expect(await currentUser()).not.toBeNull();
    forgetBrecxAnswers();
    expect(await currentUser()).not.toBeNull();
    later(120_000);
    expect(await currentUser()).toBeNull();
  });
  it("an outage doesn't bring back someone who was refused", async () => {
    await startBrecxSession(person);
    says({ active: false });
    expect(await currentUser()).toBeNull();
    answer = () => new Response("", { status: 500 });
    later(61_000);
    expect(await currentUser()).toBeNull();
    forgetBrecxAnswers();
    expect(await currentUser()).toBeNull();
  });
  it("a cookie from the older sign-ins no longer opens anything", async () => {
    rows.push(member());
    const key = createHash("sha256").update("signin-v1:dev-only-connections-secret").digest();
    const body = `m1.${Date.now()}`;
    jar.set(SESSION_COOKIE, `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`);
    expect(await currentUser()).toBeNull();
    await expect(requireEditor()).rejects.toThrow(/Sign in/);
    await startBrecxSession(person); // the same person, through Brecx
    expect((await currentUser())?.id).toBe("m1");
  });
  it("works without a secret, and sends one only when there is one", async () => {
    const sent = () => new URLSearchParams((brecx.mock.lastCall as unknown as [string, { body: URLSearchParams }])[1].body);
    await startBrecxSession(person);
    await currentUser();
    expect(sent().get("client_secret")).toBe("s3cret");
    vi.stubEnv("BRECX_CLIENT_SECRET", ""); later(61_000);
    expect(await currentUser()).not.toBeNull();
    expect(sent().has("client_secret")).toBe(false);
    expect(sent().get("client_id")).toBe("analytics");
  });
  it("nobody is signed in while Brecx isn't set up", async () => {
    await startBrecxSession(person);
    vi.stubEnv("BRECX_CLIENT_ID", "");
    expect(await currentUser()).toBeNull();
  });
});

describe("levels", () => {
  it("a viewer looks, an editor changes, and an unknown level only looks", async () => {
    await startBrecxSession(person);
    for (const [role, edit] of [["viewer", false], ["editor", true], ["boss", false]] as const) {
      says({ active: true, role }); later(61_000);
      expect(await ownerState()).toMatchObject({ isOwner: true, canEdit: edit });
      await expect(requireOwner()).resolves.toBeUndefined();
      if (edit) await expect(requireEditor()).resolves.toBeUndefined(); else await expect(requireEditor()).rejects.toThrow(/Editor level/);
    }
  });
});

describe("the trip to Brecx and back", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const idToken = (claims: object, key = privateKey) => {
    const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const body = `${b({ alg: "EdDSA", kid: "k" })}.${b({ iss: "https://auth.test", aud: "analytics", exp: Date.now() / 1000 + 60, ...person, ...claims })}`;
    return `${body}.${sign(null, Buffer.from(body), key).toString("base64url")}`;
  };
  const trip = async (make: (nonce: string) => string) => {
    const { url, cookie } = brecxStart("https://a.test", "/orders");
    const kept = readKept(cookie)!;
    expect(new URL(url).searchParams.get("state")).toBe(kept.state);
    vi.stubGlobal("fetch", async (u: string) => Response.json(u.endsWith("jwks.json") ? { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k" }] } : { id_token: make(kept.nonce) }));
    return brecxFinish("https://a.test", "code", kept);
  };
  it("goes straight to Google only from the Google button", () => {
    const idp = (google: boolean) => new URL(brecxStart("https://a.test", "/", false, google).url).searchParams.get("idp");
    expect([idp(true), idp(false)]).toEqual(["google", null]);
  });
  it("reads who signed in", async () => {
    expect(await trip((nonce) => idToken({ nonce }))).toEqual(person);
  });
  it("refuses a token that is forged, old, for another app or for another sign-in", async () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    await expect(trip((nonce) => idToken({ nonce }, other))).rejects.toThrow();
    await expect(trip((nonce) => idToken({ nonce, exp: 1 }))).rejects.toThrow();
    await expect(trip((nonce) => idToken({ nonce, aud: "retention" }))).rejects.toThrow();
    await expect(trip((nonce) => idToken({ nonce, iss: "https://evil.test" }))).rejects.toThrow();
    await expect(trip(() => idToken({ nonce: "x" }))).rejects.toThrow();
  });
  it("a broken cookie is no cookie", () => {
    expect(readKept(undefined)).toBeNull();
    expect(readKept("zzz")).toBeNull();
  });
});
