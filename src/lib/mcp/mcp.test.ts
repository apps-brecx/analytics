import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ prisma: {} }));

import { backTo, readAsk } from "./access";
import { clientPage, findClient, parseRegistration, publicIp, redirectListed, redirectOk, redirectPlace } from "./clients";
import { claudeCompanyLink, claudeLink, cursorLink, vscodeLink } from "./links";
import { inTurn } from "./server";
import { accessToken, clientToken, pkceOk, readAccess, readClient, readRefresh, refreshToken } from "./tokens";
import { Prisma } from "@prisma/client";
import { findTools } from "./data";
import { written } from "./data/kit";
import { CLOSED, TABLES } from "./data/tables";
import { getsAll } from "./server";

const BASE = "https://dash.example", CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const client = { name: "Claude", redirects: [CLAUDE] };
const good = { client_id: "x", redirect_uri: CLAUDE, response_type: "code", code_challenge: "a".repeat(43), code_challenge_method: "S256", state: "s 1", resource: `${BASE}/mcp` };

describe("keys", () => {
  it("reads back only what we signed, as the kind it was signed for", () => {
    expect(readAccess(accessToken("app1"))).toBe("app1");
    expect(readRefresh(refreshToken("app1", 3))).toEqual({ id: "app1", n: 3 });
    expect(readClient(clientToken(client))).toEqual(client);
    expect(readAccess(refreshToken("app1", 9999999999))).toBeNull();
    expect(readRefresh(accessToken("app1"))).toBeNull();
    expect(readAccess(accessToken("app1").replace("app1", "app2"))).toBeNull();
    for (const v of ["", "saa", "saa.a.b.c", "....", "saa.app1.9999999999."]) expect(readAccess(v)).toBeNull();
  });
  it("lets an access key end after an hour", () => {
    const t = accessToken("a", 0);
    expect(readAccess(t, 3599_000)).toBe("a");
    expect(readAccess(t, 3600_000)).toBeNull();
  });
  it("checks PKCE", () => {
    const v = "v".repeat(50), c = createHash("sha256").update(v).digest("base64url");
    expect(pkceOk(v, c)).toBe(true);
    expect(pkceOk("w".repeat(50), c)).toBe(false);
    expect(pkceOk("", c)).toBe(false);
  });
});

describe("where approval may send the browser", () => {
  it("allows https, this computer and app schemes, nothing that runs code", () => {
    for (const v of [CLAUDE, "http://localhost:3118/callback", "http://127.0.0.1/cb", "http://[::1]:9/cb", "cursor://anysphere.cursor-mcp/oauth/callback"]) expect(redirectOk(v), v).toBe(true);
    for (const v of ["http://evil.example/cb", "javascript:alert(1)", "data:text/html,x", "https://a@b.example/", "https://x.example/#f", "nope", ""]) expect(redirectOk(v), v).toBe(false);
  });
  it("needs the exact listed address, any port on this computer", () => {
    expect(redirectListed(CLAUDE, [CLAUDE])).toBe(true);
    expect(redirectListed(`${CLAUDE}/x`, [CLAUDE])).toBe(false);
    expect(redirectListed("https://claude.ai:444/api/mcp/auth_callback", [CLAUDE])).toBe(false);
    expect(redirectListed("http://localhost:5555/callback", ["http://localhost/callback"])).toBe(true);
    expect(redirectListed("http://localhost:5555/other", ["http://localhost/callback"])).toBe(false);
    expect(redirectListed("http://127.0.0.1:5555/callback", ["http://localhost/callback"])).toBe(false);
  });
  it("names the place in words", () => {
    expect(redirectPlace(CLAUDE)).toBe("claude.ai");
    expect(redirectPlace("http://localhost:1/c")).toBe("this computer");
    expect(redirectPlace("cursor://x/y")).toBe("the cursor app on this computer");
  });
});

describe("which app is asking", () => {
  it("reads an app's own page only when it names the same id", async () => {
    const id = "https://app.example/client.json";
    expect(await findClient(id, async () => ({ client_id: "https://other.example/c", client_name: "X", redirect_uris: [CLAUDE] }))).toBeNull();
    expect(await findClient(id, async () => ({ client_id: id, client_name: " Cla\u202Eude\n", redirect_uris: [CLAUDE] }))).toEqual({ name: "Cla ude", redirects: [CLAUDE] });
  });
  it("never reads from inside our own network", () => {
    for (const v of ["http://a.example/c", "https://a.example/", "https://10.0.0.1/c", "https://[::1]/c", "https://a.example:8443/c", "https://intranet/c", "sa1.x"]) expect(clientPage(v), v).toBeNull();
    for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "192.168.1.1", "172.20.0.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", "x"]) expect(publicIp(ip), ip).toBe(false);
    for (const ip of ["160.79.104.10", "8.8.8.8", "2606:4700::1111"]) expect(publicIp(ip), ip).toBe(true);
  });
  it("checks a registration", () => {
    expect(parseRegistration({ redirect_uris: [CLAUDE] }).name).toBe("AI app");
    expect(() => parseRegistration({ redirect_uris: ["http://evil.example"] })).toThrow();
    expect(() => parseRegistration({})).toThrow();
  });
});

describe("what the app asks for", () => {
  it("accepts a complete request", () => expect(readAsk(good, client, BASE)).toEqual({ ask: { clientId: "x", redirectUri: CLAUDE, challenge: "a".repeat(43), state: "s 1" } }));
  it("never sends the browser to an address that isn't listed", () => {
    expect(readAsk({ ...good, redirect_uri: "https://evil.example/cb" }, client, BASE)).toHaveProperty("stop");
    expect(readAsk(good, null, BASE)).toHaveProperty("stop");
    expect(readAsk({}, null, BASE)).toHaveProperty("stop");
  });
  it("tells the app about everything else, with the state and who answers", () => {
    for (const over of [{ response_type: "token" }, { code_challenge_method: "plain" }, { code_challenge: undefined }, { resource: "https://other.example/mcp" }]) {
      const r = readAsk({ ...good, ...over }, client, BASE);
      const u = new URL("back" in r ? r.back : "x:");
      expect(u.origin + u.pathname).toBe(CLAUDE);
      expect([u.searchParams.has("error"), u.searchParams.get("state"), u.searchParams.get("iss")]).toEqual([true, "s 1", BASE]);
    }
  });
  it("keeps the query an app already had in its address", () => expect(backTo("https://a.example/cb?k=1", BASE, { code: "c" }, null)).toBe("https://a.example/cb?k=1&code=c&iss=https%3A%2F%2Fdash.example"));
});

it("runs two lookups at a time, in order, and goes on after a failure", async () => {
  let now = 0, most = 0;
  const order: number[] = [];
  const job = (n: number) => inTurn(async () => { most = Math.max(most, ++now); order.push(n); await new Promise((r) => setTimeout(r, 5)); now--; if (n === 1) throw new Error("x"); return n; });
  const r = await Promise.allSettled([0, 1, 2, 3, 4, 5].map(job));
  expect(most).toBe(2);
  expect(order).toEqual([0, 1, 2, 3, 4, 5]);
  expect(r.filter((x) => x.status === "rejected")).toHaveLength(1);
});

it("fills the address in for each app, in the shape its documentation gives", () => {
  const at = "https://dash.example/mcp";
  for (const [link, path] of [[claudeLink(at), "/customize/connectors"], [claudeCompanyLink(at), "/admin-settings/connectors"]]) {
    const u = new URL(link);
    expect([u.origin, u.pathname, u.searchParams.get("modal"), u.searchParams.get("connectorName"), u.searchParams.get("connectorUrl")]).toEqual(["https://claude.ai", path, "add-custom-connector", "Syruvia Analytics", at]);
  }
  const c = new URL(cursorLink(at));
  expect([c.protocol, c.host, c.pathname, c.searchParams.get("name")]).toEqual(["cursor:", "anysphere.cursor-deeplink", "/mcp/install", "Syruvia Analytics"]);
  expect(JSON.parse(atob(c.searchParams.get("config")!))).toEqual({ url: at });
  expect(vscodeLink(at).startsWith("vscode:mcp/install?")).toBe(true);
  expect(JSON.parse(decodeURIComponent(vscodeLink(at).split("?")[1]))).toEqual({ name: "Syruvia Analytics", type: "http", url: at });
});

it("decides about every database table: readable by AI apps, or closed", () => {
  const all = Prisma.dmmf.datamodel.models.map((m) => m.name).sort();
  expect([...Object.keys(TABLES), ...CLOSED].sort()).toEqual(all);
});

it("leaves contact details and keys out of every answer", () => {
  const out = JSON.parse(written({ email: "a@b.com", who: { firstName: "Ann", phoneHash: "x" }, url: "/x?e=a%40b.com", at: new Date(NaN), m: new Map([["k", 1.23456789]]) }));
  expect(out).toEqual({ who: { firstName: "Ann" }, url: "/x?e=[email hidden]", at: null, m: { k: 1.2346 } });
});

it("says when a list was cut, and never cuts the days of a period", () => {
  const list = Array.from({ length: 80 }, (_, n) => ({ n })), byDay = Array.from({ length: 400 }, (_, n) => ({ day: String(n), n }));
  const x = JSON.parse(written({ list, byDay }, 50));
  expect(x.shortened).toEqual(["list: first 50 of 80"]);
  expect([x.data.list.length, x.data.byDay.length]).toEqual([50, 400]);
  expect(written({ long: Array.from({ length: 500 }, () => "x".repeat(2000)) }, 500).length).toBeLessThan(95_000);
});

it("gives Claude every tool and other apps the short list", () => {
  for (const a of [{ host: "claude.ai", name: "x" }, { host: "claude.com", name: "x" }, { host: "localhost", name: "Claude Code (syruvia)" }]) expect(getsAll(a), a.host).toBe(true);
  for (const a of [{ host: "chatgpt.com", name: "ChatGPT" }, { host: "notclaude.ai", name: "x" }, { host: "cursor", name: "Cursor" }]) expect(getsAll(a), a.host).toBe(false);
});

it("finds tools by what they show", () => {
  expect(findTools("profit by month")[0].name).toBe("profit_by_month");
  expect(findTools("net sales").map((t) => t.name)).toContain("metric_net_sales");
  expect(findTools("linear attribution model")[0].name).toMatch(/^attribution_model_linear/);
  expect(findTools("zzzz")).toEqual([]);
});
