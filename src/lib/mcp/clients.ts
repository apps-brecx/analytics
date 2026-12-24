// Which AI app is asking. An app either has a public page describing itself (its client id is that page's address, as
// Claude and ChatGPT do) or registers first at /api/mcp/register. Either way what counts is where approval may send
// the browser back to: only an address the app listed.
import { lookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { z } from "zod";
import { readClient, type Client } from "./tokens";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const BAD_SCHEMES = new Set(["javascript:", "data:", "vbscript:", "file:", "blob:", "about:", "view-source:", "ws:", "wss:", "ftp:"]);

/** https, this computer (http://localhost), or a desktop app's own scheme (cursor://...). */
export function redirectOk(v: string): boolean {
  let u: URL;
  try { u = new URL(v); } catch { return false; }
  if (v.length > 500 || u.hash || u.username || u.password || BAD_SCHEMES.has(u.protocol)) return false;
  return u.protocol !== "http:" || LOOPBACK.has(u.hostname);
}

/** Exactly one of the listed addresses. On this computer the port may differ: apps open a free one each time (RFC 8252). */
export function redirectListed(asked: string, listed: string[]): boolean {
  if (!redirectOk(asked)) return false;
  if (listed.includes(asked)) return true;
  const portless = (v: string) => { try { const u = new URL(v); if (u.protocol !== "http:" || !LOOPBACK.has(u.hostname)) return null; u.port = ""; return u.href; } catch { return null; } };
  const a = portless(asked);
  return a !== null && listed.some((l) => portless(l) === a);
}

/** Where the browser goes after approval, in words for the approval page. */
export function redirectPlace(v: string): string {
  const u = new URL(v);
  if (u.protocol === "https:") return u.host;
  return u.protocol === "http:" ? "this computer" : `the ${u.protocol.slice(0, -1)} app on this computer`;
}

export const cleanAppName = (v: unknown) => String(v ?? "").replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 60);

const Doc = z.object({ client_name: z.string().optional(), redirect_uris: z.array(z.string()).min(1).max(20), token_endpoint_auth_method: z.string().optional() });

/** What an app sends to register, checked; an Error's text goes back to it. */
export function parseRegistration(body: unknown): Client {
  const p = Doc.safeParse(body);
  if (!p.success) throw new Error("redirect_uris is required.");
  if (!p.data.redirect_uris.every(redirectOk)) throw new Error("redirect_uris must be https, http://localhost, or an app's own scheme.");
  return { name: cleanAppName(p.data.client_name) || "AI app", redirects: p.data.redirect_uris };
}

// Addresses inside our own network: a client id must never make this server read from them.
const inside = new BlockList(), inside6 = new BlockList(); // apart, or the IPv6 rules would also match every IPv4 address
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) inside.addSubnet(net, bits, "ipv4");
// Only 2000::/3 is public IPv6; within it, these carry an IPv4 address or are reserved.
for (const [net, bits] of [["::", 3], ["4000::", 2], ["8000::", 1], ["2001::", 32], ["2002::", 16]] as const) inside6.addSubnet(net, bits, "ipv6");
export const publicIp = (ip: string) => { const f = isIP(ip); return f === 4 ? !inside.check(ip, "ipv4") : f === 6 && !inside6.check(ip, "ipv6"); };

/** Checked at the moment of connecting, so a name can't answer one address to the check and another to the request. */
const publicLookup: LookupFunction = (host, opts, cb) => {
  lookup(host, { ...opts, all: true }, (err, found) => {
    if (err) return cb(err, "", 4);
    if (!found.length || !found.every((a) => publicIp(a.address))) return cb(new Error("not a public address"), "", 4);
    if (opts.all) return (cb as unknown as (e: null, a: typeof found) => void)(null, found);
    cb(null, found[0].address, found[0].family);
  });
};

function readJson(url: URL): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request(url, { lookup: publicLookup, headers: { accept: "application/json", "user-agent": "analytics-mcp" }, signal: AbortSignal.timeout(6000) }, (res) => {
      if (res.statusCode !== 200) { res.destroy(); return reject(new Error(`answered ${res.statusCode}`)); } // redirects are not followed
      const got: Buffer[] = [];
      let size = 0;
      res.on("data", (b: Buffer) => { size += b.length; if (size > 64_000) { res.destroy(); reject(new Error("too long")); } else got.push(b); });
      res.on("end", () => { try { resolve(JSON.parse(Buffer.concat(got).toString("utf8"))); } catch (e) { reject(e); } });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

export function clientPage(id: string): URL | null {
  try {
    const u = new URL(id);
    return u.protocol === "https:" && u.pathname !== "/" && !u.port && !u.username && !u.password && !u.hash && !isIP(u.hostname.replace(/^\[|\]$/g, "")) && u.hostname.includes(".") ? u : null;
  } catch { return null; }
}

const kept = new Map<string, { at: number; client: Client }>();

/** The app behind a client id, or null when it can't be told. */
export async function findClient(id: string, read = readJson): Promise<Client | null> {
  if (id.startsWith("sa1.")) return readClient(id);
  const url = clientPage(id);
  if (!url || id.length > 500) return null;
  const have = kept.get(id);
  if (have && Date.now() - have.at < 10 * 60_000) return have.client;
  try {
    const raw = await read(url);
    if ((raw as { client_id?: unknown })?.client_id !== id) throw new Error("its page names another client id");
    const client = parseRegistration(raw);
    if (kept.size > 200) kept.clear();
    kept.set(id, { at: Date.now(), client });
    return client;
  } catch (e) {
    console.error("[mcp] client page", url.host, (e as Error).message);
    return null;
  }
}
