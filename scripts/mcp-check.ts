// AI apps (src/lib/mcp) on the test database: let one in, ask every tool, check its numbers are the dashboard's, renew
// its keys, and make sure it stops working when it should. A stand-in answers for Brecx.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "../src/lib/db";

const BASE = "http://dash.test", REDIRECT = "https://app.example/back", verifier = "v".repeat(60);
let failed = 0;
const check = (what: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };

async function main() {
  let role = "editor";
  const brecx = createServer((_q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ active: true, role })); });
  await new Promise<void>((go) => brecx.listen(0, go));
  process.env.BRECX_AUTH_URL = `http://localhost:${(brecx.address() as AddressInfo).port}`;
  process.env.BRECX_CLIENT_ID = "analytics";
  const { allow, appFor, refresh, swapCode, readAsk } = await import("../src/lib/mcp/access");
  const { mcp } = await import("../src/lib/mcp/server");
  const { forgetBrecxAnswers } = await import("../src/lib/brecx");
  const { computeTotals } = await import("../src/lib/metrics");
  const { getFilters } = await import("../src/lib/filters");
  const { TOOLS } = await import("../src/lib/chat/tools");

  const who = await prisma.teamMember.create({ data: { name: "Check", email: `mcp-check-${Date.now()}@example.com`, brecxId: `mcp-check-${Date.now()}` } });
  try {
    const client = { name: "Check app", redirects: [REDIRECT] };
    const letIn = async () => {
      const r = readAsk({ client_id: "check", redirect_uri: REDIRECT, response_type: "code", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }, client, BASE);
      if (!("ask" in r)) throw new Error("the request was refused");
      return { client_id: "check", redirect_uri: REDIRECT, code: await allow(r.ask, client, { id: who.id, sid: "s" }, BASE), code_verifier: verifier };
    };
    const refused = (p: Promise<unknown>) => p.then(() => false, () => true);
    const req = (token: string, body?: unknown) => new Request(`${BASE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body ?? {}) });
    const call = async (method: string, params: unknown) => {
      const text = await (await mcp.fetch(req("x", { jsonrpc: "2.0", id: 1, method, params }))).text();
      return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6)).result;
    };

    const swap = await letIn();
    check("a wrong verifier gets nothing", await refused(swapCode({ ...swap, code_verifier: "w".repeat(60) })));
    let keys = await swapCode(swap);
    check("the app is let in", (await appFor(req(keys.access_token), BASE)) !== null);
    check("its key works for this address only", (await appFor(req(keys.access_token), "http://other.test")) === null);
    check("no key, no answer", (await appFor(req("nope"), BASE)) === null);

    const f = await getFilters({ range: "30d", compare: "none", model: "house", window: "30" });
    const args: Record<string, unknown> = { get_guide: { topic: "database" }, get_data_status: {}, query_database: { sql: `SELECT COUNT(*) AS n FROM "Order"`, reason: "count" } };
    const tools = (await call("tools/list", {})).tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    check("every tool of the Ask panel is offered, marked read-only", TOOLS.every((t) => tools.some((x) => x.name === t.name)) && tools.every((x) => x.annotations.readOnlyHint));
    for (const t of tools) {
      const r = await call("tools/call", { name: t.name, arguments: args[t.name] ?? f.range });
      check(`${t.name} answers`, !r.isError && r.content[0].text.length > 10);
      if (t.name === "get_metrics") {
        const want = await computeTotals(f.range, f.channels), got = JSON.parse(r.content[0].text).metrics;
        check("its numbers are Home's numbers", (Object.keys(want) as (keyof typeof want)[]).every((k) => Math.abs(Number(got[k]) - Number(want[k])) < 0.001 || !Number.isFinite(Number(want[k]))));
      }
    }
    check("it can't change anything", (await call("tools/call", { name: "query_database", arguments: { sql: `WITH x AS (DELETE FROM "Order" RETURNING 1) SELECT * FROM x`, reason: "no" } })).isError === true);

    const first = keys.refresh_token, renew = (t: string) => refresh({ client_id: "check", refresh_token: t });
    const [a, b] = await Promise.all([renew(first), renew(first)]);
    check("two renewals at once both work", a.refresh_token === b.refresh_token);
    keys = await renew(a.refresh_token);
    role = "viewer"; forgetBrecxAnswers();
    check("a viewer's app gets nothing", (await appFor(req(keys.access_token), BASE)) === null && await refused(renew(keys.refresh_token)));
    role = "editor"; forgetBrecxAnswers();
    check("and works again for an editor", (await appFor(req(keys.access_token), BASE)) !== null);
    check("an old key that comes back disconnects the app", await refused(renew(first)) && (await appFor(req(keys.access_token), BASE)) === null);

    const again = await letIn(), k2 = await swapCode(again);
    check("a code used twice disconnects the app", await refused(swapCode(again)) && (await appFor(req(k2.access_token), BASE)) === null);
    const k3 = await swapCode(await letIn());
    await prisma.teamMember.update({ where: { id: who.id }, data: { signOutAt: new Date(Date.now() + 1000) } });
    check("signing out on all devices ends it", (await appFor(req(k3.access_token), BASE)) === null);
  } finally {
    await prisma.teamMember.delete({ where: { id: who.id } });
    brecx.close();
  }
  console.log(failed ? `${failed} checks failed.` : "AI apps: all checks passed.");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
