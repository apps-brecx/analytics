import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseUa } from "@/lib/collector";
import { replayConfig } from "@/lib/site/replay";

export const dynamic = "force-dynamic";

let script: string | null = null;
async function load() {
  if (script) return script;
  const [lib, core] = await Promise.all([
    readFile(join(process.cwd(), "node_modules/@rrweb/record/dist/record.umd.min.cjs"), "utf8"),
    readFile(join(process.cwd(), "public/rec-core.js"), "utf8"),
  ]);
  // rrweb (MIT licence, github.com/rrweb-io/rrweb) followed by our uploader
  script = `${lib.replace(/\n\/\/# sourceMappingURL=[^\n]*\s*$/, "")}\n;${core}`;
  return script;
}

/** The session recorder. Empty when recording is switched off, so the storefront needs no change to stop it. */
export async function GET(req: Request) {
  const headers = { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=600" };
  const off = { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" };
  try {
    if (parseUa(req.headers.get("user-agent") ?? "").isBot || !(await replayConfig()).enabled) return new Response("/* recording off */", { headers: off });
    return new Response(await load(), { headers });
  } catch (e) {
    console.error("rec.js", e);
    return new Response("/* recorder unavailable */", { headers: off });
  }
}
