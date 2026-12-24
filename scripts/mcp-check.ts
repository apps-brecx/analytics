// AI apps (src/lib/mcp) on the test database: let one in, ask every tool, check its numbers are the dashboard's, renew
// its keys, and make sure it stops working when it should. A stand-in answers for Brecx.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "../src/lib/db";

const BASE = "http://dash.test", REDIRECT = "https://app.example/back", verifier = "v".repeat(60);
/** Numbers that are plain sums, so their days must add up to the total (customers and visitors count people, who come back). */
const ADDITIVE = /^(netSales|grossSales|totalSales|orders|adSpend|discounts|returns|taxes|cogs|units|sessions|pageviews)$/;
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
  const { NUMBERS, waysToSplit } = await import("../src/lib/mcp/data/metrics");
  const { ALL_MODELS, OVERLAPPING_MODELS } = await import("../src/lib/attribution");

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
    const as = (name: string, host: string) => ({ authInfo: { token: "", clientId: "check", scopes: [], extra: { app: { id: "none", name, host, personId: who.id } } } });
    const claude = as("Claude", "claude.ai"), other = as("ChatGPT", "chatgpt.com");
    const call = async (method: string, params: unknown, app = claude) => {
      const text = await (await mcp.fetch(req("x", { jsonrpc: "2.0", id: 1, method, params }), app)).text();
      return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6)).result;
    };

    const swap = await letIn();
    check("a wrong verifier gets nothing", await refused(swapCode({ ...swap, code_verifier: "w".repeat(60) })));
    let keys = await swapCode(swap);
    check("the app is let in", (await appFor(req(keys.access_token), BASE)) !== null);
    check("its key works for this address only", (await appFor(req(keys.access_token), "http://other.test")) === null);
    check("no key, no answer", (await appFor(req("nope"), BASE)) === null);

    const f = await getFilters({ range: "30d", compare: "none", model: "house", window: "30" });
    type Listed = { name: string; description: string; inputSchema: { properties?: Record<string, unknown>; required?: string[] }; annotations: { readOnlyHint: boolean } };
    const tools = (await call("tools/list", {})).tools as Listed[], names = new Set(tools.map((t) => t.name));
    console.log(`     ${tools.length} tools, ${Math.round(JSON.stringify(tools).length / 1000)} KB; the largest ${Math.max(...tools.map((t) => JSON.stringify(t).length))} characters`);
    check("every tool is marked read-only, named once, and small enough for every app", names.size === tools.length && tools.every((x) => x.annotations.readOnlyHint && /^[a-z0-9_]{1,64}$/.test(x.name) && JSON.stringify(x).length < 14_000));
    check("every tool of the Ask panel is offered", TOOLS.every((t) => names.has(t.name)));

    // Ask every one of them something, with real records where one is needed.
    const order = await prisma.order.findFirstOrThrow({ where: { customerId: { not: null }, cancelledAt: null }, orderBy: { processedAt: "desc" } });
    const line = await prisma.orderLine.findFirstOrThrow({ where: { productId: { not: null } } });
    const visit = await prisma.webSession.findFirstOrThrow({ where: { isBot: false, orderId: { not: null } }, orderBy: { startedAt: "desc" } });
    const ad = await prisma.adEntity.findFirstOrThrow({ where: { level: "campaign" } });
    const report = await prisma.report.create({ data: { ownerId: who.id, name: "Check", blocks: [{ id: "a", kind: "chart", w: 2, spec: { v: 1, title: "Sales", chart: "line", q: { metrics: ["netSales"], across: { time: "day" } } } }] } });
    const list = await prisma.savedList.create({ data: { ownerId: who.id, name: "Check", kind: "order", items: { create: { refId: order.id } } } });
    const someone = await prisma.report.create({ data: { ownerId: "someone-else", name: "Not yours" } });
    const values: Record<string, unknown> = { ...f.range, until: f.range.to, order: order.name, product: line.productId, customer_id: order.customerId, visitor_id: visit.visitorId, visit_id: visit.id, report_id: report.id, list_id: list.id, id: ad.id, page_type: "home", query: "vanilla", search: "roas", topic: "database", sql: `SELECT COUNT(*) AS n FROM "Order"`, reason: "count", platform: "meta", report: { metrics: ["creditedRevenue", "creditedOrders"], across: { dim: "marketingChannel" } } };
    const own: Record<string, unknown> = { orders_breakdown: { by: "source" }, lifetime_value_by_source: { by: "source" }, buyer_journey: { visitor_id: visit.visitorId } };
    const ask = async (t: Listed, more: object = {}, app = claude) => {
      const given = Object.fromEntries((t.inputSchema.required ?? []).filter((k) => values[k] !== undefined).map((k) => [k, values[k]]));
      const r = await call("tools/call", { name: t.name, arguments: { ...given, ...(own[t.name] as object), ...more } }, app);
      return { bad: r.isError === true, text: r.content?.[0]?.text as string ?? "" };
    };
    const wrong: string[] = [], leaks: string[] = [], slow: string[] = [];
    const contacts = await prisma.customer.findMany({ where: { email: { not: null } }, select: { email: true, phone: true, emailHash: true }, take: 3000 });
    const secret = contacts.flatMap((c) => [c.email, c.phone, c.emailHash]).filter((x): x is string => !!x && x.length > 6);
    const answers = new Map<string, string>();
    for (const t of tools) {
      const at = Date.now(), r = await ask(t);
      answers.set(t.name, r.text);
      if (r.bad || r.text.length < 2) wrong.push(`${t.name}: ${r.text.slice(0, 200)}`);
      if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(r.text.replace(/mcp-check-\d+@example\.com/g, "")) || /\b[a-f0-9]{64}\b/.test(r.text) || secret.some((x) => r.text.includes(x))) leaks.push(t.name);
      if (Date.now() - at > 5000) slow.push(`${t.name} ${Date.now() - at} ms`);
      if (r.text.length > 150_000) wrong.push(`${t.name}: ${r.text.length} characters is more than Claude reads`);
    }
    wrong.forEach((w) => console.log(`       ${w}`));
    if (slow.length) console.log(`     slow: ${slow.join(", ")}`);
    check(`all ${tools.length} tools answer`, !wrong.length);
    check(`none gives an email address, phone number or fingerprint ${leaks.join(", ")}`, !leaks.length);

    // The numbers are the dashboard's.
    const want = await computeTotals(f.range, f.channels) as Record<string, number | null>;
    const same = (a: unknown, b: unknown) => (a == null || !Number.isFinite(Number(a)) ? b == null : Math.abs(Number(a) - Number(b)) < 0.002);
    const got = JSON.parse(answers.get("get_metrics")!).metrics;
    check("get_metrics gives Home's numbers", Object.keys(want).every((k) => !Number.isFinite(Number(want[k])) || same(want[k], got[k])));
    const byKey = new Map(NUMBERS.map((m) => [m.key, JSON.parse(answers.get(`metric_${m.key.replace(/([A-Z])/g, "_$1").toLowerCase()}`)!) as { value: number | null }]));
    const missing = Object.keys(want).filter((k) => !byKey.has(k)), off = Object.keys(want).filter((k) => byKey.has(k) && !same(want[k], byKey.get(k)!.value));
    check(`every number Home works out has its own tool ${missing.join(", ")}`, !missing.length);
    check(`and each gives Home's value ${off.map((k) => `${k}: ${want[k]} / ${byKey.get(k)!.value}`).join(", ")}`, !off.length);

    // Every way to split every number works, and counts and money add back up to the total.
    const splits: string[] = [], sums: string[] = [];
    const ADDS = new Set(["int", "money"]), whole = new Set(["day", "week", "month"]);
    for (const m of NUMBERS) {
      const t = tools.find((x) => x.name === `metric_${m.key.replace(/([A-Z])/g, "_$1").toLowerCase()}`)!;
      for (const by of waysToSplit(m.key)) {
        const r = await ask(t, { by, compare: "none", limit: 500 });
        if (r.bad) { splits.push(`${t.name} by ${by}: ${r.text.slice(0, 160)}`); continue; }
        const x = JSON.parse(r.text), d = x.data ?? x;
        if (!d.split) splits.push(`${t.name} by ${by}: no split`);
        else if (whole.has(by) && ADDS.has(m.fmt) && ADDITIVE.test(m.key)) {
          const sum = d.split.rows.reduce((a: number, p: { value: number | null }) => a + (p.value ?? 0), 0);
          if (Math.abs(sum - (d.value ?? 0)) > Math.max(0.02 * d.split.rows.length, 0.001 * Math.abs(d.value ?? 0))) sums.push(`${m.key} by ${by}: ${sum.toFixed(2)} vs ${d.value}`);
        }
      }
    }
    [...splits, ...sums].forEach((w) => console.log(`       ${w}`));
    check("every number can be split every way it says", !splits.length);
    check("days, weeks and months add up to the total", !sums.length);

    // Each model credits exactly the sales it should, whichever tool is asked.
    const credited = (name: string) => (JSON.parse(answers.get(name)!).rows as { creditedRevenue: number }[]).reduce((a, r) => a + r.creditedRevenue, 0);
    const first = credited("attribution_model_house");
    check("every model that shares out sales credits the same total", ALL_MODELS.filter((m) => !OVERLAPPING_MODELS.includes(m)).every((m) => Math.abs(credited(`attribution_model_${m}`) - first) < 1));

    // What belongs to one person stays theirs.
    check("someone else's private report can't be opened", (await call("tools/call", { name: "run_saved_report", arguments: { report_id: someone.id, ...f.range } })).isError === true && !answers.get("list_saved_reports")!.includes(someone.id) && answers.get("list_saved_reports")!.includes(report.id));
    check("a table's keys and contact columns can't be asked for", (await call("tools/call", { name: "table_customer", arguments: { columns: ["email"] } })).isError === true && (await call("tools/call", { name: "table_order", arguments: { where: [{ column: "emailHash", op: "=", value: "x" }] } })).isError === true);
    const inj = await call("tools/call", { name: "table_order", arguments: { where: [{ column: "name", op: "=", value: "x' OR '1'='1" }] } });
    check("a filter's text is only ever text", !inj.isError && JSON.parse(inj.content[0].text).rows.length === 0);

    // Other apps: a short list that still reaches everything.
    const few = (await call("tools/list", {}, other)).tools as Listed[];
    const found = JSON.parse((await call("tools/call", { name: "find_data", arguments: { about: "profit by month" } }, other)).content[0].text) as { tool: string }[];
    const viaGet = await call("tools/call", { name: "get_data", arguments: { tool: "metric_net_sales", input: f.range } }, other);
    check(`other apps get ${few.length} tools that reach the same numbers`, few.length < 12 && found[0].tool === "profit_by_month" && same(want.netSales, JSON.parse(viaGet.content[0].text).value));
    check("and a wrong name or input says so", (await call("tools/call", { name: "get_data", arguments: { tool: "nope" } }, other)).isError === true && (await call("tools/call", { name: "get_data", arguments: { tool: "metric_net_sales", input: {} } }, other)).isError === true);
    await prisma.report.deleteMany({ where: { id: { in: [report.id, someone.id] } } });
    await prisma.savedList.delete({ where: { id: list.id } });
    check("it can't change anything", (await call("tools/call", { name: "query_database", arguments: { sql: `WITH x AS (DELETE FROM "Order" RETURNING 1) SELECT * FROM x`, reason: "no" } })).isError === true);

    const old = keys.refresh_token, renew = (t: string) => refresh({ client_id: "check", refresh_token: t });
    const [a, b] = await Promise.all([renew(old), renew(old)]);
    check("two renewals at once both work", a.refresh_token === b.refresh_token);
    keys = await renew(a.refresh_token);
    role = "viewer"; forgetBrecxAnswers();
    check("a viewer's app gets nothing", (await appFor(req(keys.access_token), BASE)) === null && await refused(renew(keys.refresh_token)));
    role = "editor"; forgetBrecxAnswers();
    check("and works again for an editor", (await appFor(req(keys.access_token), BASE)) !== null);
    check("an old key that comes back disconnects the app", await refused(renew(old)) && (await appFor(req(keys.access_token), BASE)) === null);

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
