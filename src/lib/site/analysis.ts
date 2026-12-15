// The visit breakdown: on request, Claude reads one website visit and writes what happened and
// what went wrong. It gets the recording (as a written account, see recording-digest.ts), every
// step the pixel logged, the shopper's other visits and order history, and how the pages and
// errors in this visit do for everyone else. Nothing runs automatically; flags.ts suggests which
// visits are worth it.
//
// What is sent: no names, emails, phone numbers or addresses. The shopper is "this shopper".
// Typed text was already hidden in the browser, and all text is masked again here.
import { gunzipSync } from "node:zlib";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { channelLabel } from "../channels";
import { chatClient, fastUnavailable, friendlyError, MODELS } from "../chat/run";
import { prisma } from "../db";
import { FUNNEL } from "../events";
import { adNames, sessionsFor } from "../records";
import { timedQuery } from "../timed";
import { STORE_TZ } from "../tz";
import { HUMAN, dur, elementLabel, n, outcomeOf, OUTCOME } from "./common";
import { FLAG_BY_KEY, sessionMarks } from "./flags";
import { RecordingDigest, maskText, mmss, safePath, type RrEvent } from "./recording-digest";
import { sessionDetail } from "./queries";

// ------------------------------------------------------------------ the report
const Moment = z.object({
  at: z.number().describe("Seconds from the start of the visit, taken from the m:ss times in the data"),
  text: z.string().describe("What happened, in one short sentence"),
  kind: z.enum(["normal", "problem", "good"]),
});
const Problem = z.object({
  title: z.string().describe("Short name of the problem, e.g. 'Add to cart button did nothing on the bundle page'"),
  detail: z.string().describe("What happened and the evidence, with times (m:ss) where useful. One or two sentences."),
  severity: z.enum(["high", "medium", "low"]).describe("high = likely cost this sale or will cost others; low = small annoyance"),
  area: z.enum(["website", "product or price", "shipping or checkout", "marketing", "shopper"]).describe("Where the problem sits. 'shopper' = nothing the store did wrong (just browsing, price shopping, distracted)."),
  fix: z.string().describe("The one thing to change or check, plainly"),
  others: z.string().nullable().describe("How many other visits hit the same thing, from the comparison section, e.g. 'Same error in 212 visits this fortnight, 0.5% of them bought vs 2.1% overall'. null if not known."),
  at: z.number().nullable().describe("Seconds from the start where it can be seen in the recording, or null"),
});
export const VisitReport = z.object({
  headline: z.string().describe("One plain sentence saying what happened in this visit"),
  verdict: z.string().describe("One or two sentences: why they did or did not buy, and how sure we can be"),
  confidence: z.enum(["high", "medium", "low"]),
  shopper: z.string().describe("Who this was in one sentence: new or returning, where they came from, what they had bought before"),
  intent: z.string().describe("What they seemed to be trying to do, in one sentence"),
  moments: z.array(Moment).describe("3 to 6 moments that tell the story, in time order. Only the turning points."),
  problems: z.array(Problem).describe("What went wrong, most costly first. Up to 3. Empty if nothing went wrong."),
  wentWell: z.array(z.string()).describe("Up to 2 things that worked, one short sentence each. Empty if none stand out."),
  nextSteps: z.array(z.string()).describe("1 or 2 things for the store to do, most valuable first"),
  blindSpots: z.string().nullable().describe("What we could not see that matters for this visit (e.g. checkout pages are not recorded), one sentence, or null"),
});
export type VisitReportT = z.infer<typeof VisitReport>;

export type AnalysisRow = { sessionId: string; status: "running" | "done" | "failed"; createdAt: Date; updatedAt: Date; model: string | null; speed: string | null; report: VisitReportT | null; costUsd: number | null; error: string | null; requestedBy: string | null };

export async function getAnalysis(sessionId: string): Promise<AnalysisRow | null> {
  try {
    const a = await prisma.sessionAnalysis.findUnique({ where: { sessionId } });
    if (!a) return null;
    return { sessionId: a.sessionId, status: a.status as AnalysisRow["status"], createdAt: a.createdAt, updatedAt: a.updatedAt, model: a.model, speed: a.speed, report: (a.report as VisitReportT | null) ?? null, costUsd: a.costUsd == null ? null : Number(a.costUsd), error: a.error, requestedBy: a.requestedBy };
  } catch { return null; } // table not there yet
}

// ------------------------------------------------------------------ cost
/** $ per million tokens: input, output. Cache writes cost 1.25x input; cache reads 0.05x. Fast mode doubles everything. */
const PRICE: Record<string, [number, number]> = { "claude-opus-5-5": [4, 20], "claude-fable-5-2": [8, 40] };
export function costOf(model: string, speed: string, u: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }) {
  const [i, o] = PRICE[model] ?? PRICE["claude-opus-5-5"];
  const m = speed === "fast" ? 2 : 1;
  return (m * (u.input_tokens * i + (u.cache_creation_input_tokens ?? 0) * i * 1.25 + (u.cache_read_input_tokens ?? 0) * i * 0.05 + u.output_tokens * o)) / 1e6;
}

// ------------------------------------------------------------------ what the model reads
const when = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
const pct = (a: number, b: number) => (!b ? "n/a" : !a ? "0%" : `${((100 * a) / b).toFixed(a / b < 0.1 ? 1 : 0)}%`);
const money = (v: unknown) => `$${n(v).toFixed(2)}`;
const s_ = (v: unknown) => (typeof v === "string" ? v : "");
const ago = (ms: number) => { const d = Math.round(ms / 86_400_000); return d === 0 ? "same day" : d === 1 ? "1 day" : `${d} days`; };
const stepName = (step: number) => [...FUNNEL].reverse().find((f) => step >= f.step)?.label ?? "Visited";

type Ev = { ts: Date; type: string; path: string | null; props: unknown };
function pixelLine(e: Ev, start: number): string | null {
  const p = (e.props ?? {}) as Record<string, unknown>;
  const at = mmss(e.ts.getTime() - start);
  const el = () => elementLabel(maskText(s_(p.text)), s_(p.el));
  switch (e.type) {
    case "page_view": return `${at} Opened ${e.path ?? "a page"}${s_(p.title) ? ` (“${maskText(s_(p.title)).slice(0, 80)}”)` : ""}`;
    case "product_viewed": return `${at} Product page${typeof p.price === "number" ? `, price ${money(p.price)}` : ""}${typeof p.variants === "number" ? `, ${p.variants} options` : ""}`;
    case "click": return `${at} Clicked ${el()}${s_(p.href) ? ` → ${safePath(s_(p.href))}` : ""}`;
    case "rage_click": return `${at} RAGE CLICK on ${el()}${p.resp === 0 ? " (the page did not react)" : ""}`;
    case "dead_click": return `${at} Dead click on ${el()} (looks clickable, nothing happened)`;
    case "add_to_cart": return `${at} Added to cart`;
    case "remove_from_cart": return `${at} Removed an item from the cart`;
    case "cart_viewed": return `${at} Looked at the cart`;
    case "search_submitted": return `${at} Searched “${maskText(s_(p.q))}”${typeof p.results === "number" ? `, ${p.results} results` : ""}`;
    case "discount_tried": return `${at} Tried discount code ${s_(p.code)}${p.ok === false ? " (rejected)" : ""}`;
    case "checkout_started": return `${at} Started checkout${typeof p.value === "number" ? ` (${money(p.value)})` : ""}`;
    case "checkout_contact_info_submitted": return `${at} Checkout: entered contact details`;
    case "checkout_address_info_submitted": return `${at} Checkout: entered address`;
    case "checkout_shipping_info_submitted": return `${at} Checkout: chose shipping`;
    case "payment_info_submitted": return `${at} Checkout: entered payment`;
    case "checkout_completed": return `${at} PURCHASED${typeof p.value === "number" ? ` ${money(p.value)}` : ""}`;
    case "js_error": return s_(p.src) === "checkout_alert" ? `${at} Checkout showed the message: “${maskText(s_(p.msg)).slice(0, 160)}”` : `${at} Page error: ${maskText(s_(p.msg)).replace(/^Uncaught /, "").slice(0, 160)}${s_(p.afterClick) ? ` (right after clicking ${elementLabel("", s_(p.afterClick))})` : ""}`;
    case "page_hidden": return typeof p.engagedMs === "number" ? `${at} Left the page or switched tabs after ${dur(p.engagedMs)} on it${typeof p.maxY === "number" && typeof p.dh === "number" && p.dh > 0 ? `, had seen ${Math.round(Math.min(1, p.maxY / p.dh) * 100)}% of the page` : ""}` : null;
    case "web_vitals": {
      const parts = [typeof p.lcp === "number" ? `main content showed after ${(p.lcp / 1000).toFixed(1)}s` : "", typeof p.inp === "number" ? `reacted to taps in ${Math.round(p.inp)} ms` : "", typeof p.cls === "number" && p.cls > 0.1 ? `layout jumped (shift ${p.cls.toFixed(2)})` : ""].filter(Boolean);
      return parts.length ? `${at} Page speed on ${e.path ?? "this page"}: ${parts.join(", ")}` : null;
    }
    case "form_abandon": return `${at} Started filling a form and left it`;
    default: return null;
  }
}

/** Reads the stored recording a few chunks at a time and writes the account of it. */
async function readRecording(sessionId: string, start: number): Promise<{ text: string; pages: number } | null> {
  const digest = new RecordingDigest(start);
  let skip = 0, bytes = 0;
  while (bytes < 25_000_000) {
    const chunks = await prisma.replayChunk.findMany({ where: { sessionId }, orderBy: [{ page: "asc" }, { seq: "asc" }], select: { data: true }, skip, take: 25 });
    if (!chunks.length) break;
    for (const c of chunks) {
      bytes += c.data.length;
      try {
        const evs = JSON.parse(gunzipSync(c.data).toString("utf8")) as RrEvent[];
        if (Array.isArray(evs)) digest.add(evs.sort((a, b) => a.timestamp - b.timestamp));
      } catch { /* skip a damaged chunk */ }
    }
    skip += chunks.length;
  }
  if (!digest.pageCount) return null;
  return { text: digest.text(22_000), pages: digest.pageCount };
}

async function safe<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch (e) { console.error("visit analysis lookup", e); return null; }
}

/** Everything about one visit, written out for the model, plus the size of each part. */
export async function visitDossier(sessionId: string) {
  const d = await sessionDetail(sessionId);
  if (!d) return null;
  const s = d.session as typeof d.session & { referrer: string | null; region: string | null; source: string | null; medium: string | null };
  const start = new Date(s.startedAt).getTime();
  const events = await prisma.event.findMany({ where: { sessionId, type: { notIn: ["scroll", "engaged", "identify", "session_start"] } }, orderBy: [{ ts: "asc" }, { id: "asc" }], take: 1500, select: { ts: true, type: true, path: true, props: true } });

  const visitor = await prisma.visitor.findUnique({ where: { id: s.visitorId }, select: { personId: true, firstSeen: true, firstChannel: true, person: { select: { emailHash: true, customerId: true } } } });
  const visitorIds = visitor?.personId ? (await prisma.visitor.findMany({ where: { personId: visitor.personId }, select: { id: true }, take: 25 })).map((v) => v.id) : [s.visitorId];
  if (!visitorIds.includes(s.visitorId)) visitorIds.push(s.visitorId);

  const [recording, others, touch, marks, customer, ordersByVisitor] = await Promise.all([
    s.recorded ? safe(readRecording(sessionId, start)) : Promise.resolve(null),
    safe(sessionsFor(visitorIds, { limit: 40 })),
    safe(prisma.touchpoint.findFirst({ where: { sessionId }, select: { platform: true, campaignId: true, adsetId: true, adId: true } })),
    safe(sessionMarks([sessionId])),
    visitor?.person?.customerId ? safe(prisma.customer.findUnique({ where: { id: visitor.person.customerId }, select: { id: true, firstOrderAt: true, lastOrderAt: true, ordersCount: true, totalSpent: true, firstChannel: true, tags: true } })) : Promise.resolve(null),
    safe(prisma.order.findMany({ where: { visitorId: { in: visitorIds } }, select: { customerId: true }, take: 5 })),
  ]);
  const customerId = customer?.id ?? ordersByVisitor?.find((o) => o.customerId)?.customerId ?? null;
  const cust = customer ?? (customerId ? await safe(prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, firstOrderAt: true, lastOrderAt: true, ordersCount: true, totalSpent: true, firstChannel: true, tags: true } })) : null);
  const orders = cust ? (await safe(prisma.order.findMany({ where: { customerId: cust.id, test: false }, orderBy: { processedAt: "desc" }, take: 12, select: { id: true, name: true, processedAt: true, channelName: true, netSales: true, discountCodes: true, cancelledAt: true, returns: true, lines: { where: { price: { gt: 0 } }, select: { title: true, quantity: true } } } }))) ?? [] : [];
  const names = touch ? await safe(adNames([touch])) : null;
  const flags = marks?.get(sessionId)?.flags ?? [];

  // ---------------------------------------------------------------- the visit itself
  const out = outcomeOf(s);
  const ad = touch?.platform && touch.adId ? names?.get(`${touch.platform}:ad:${touch.adId}`) : null;
  const campaign = (touch?.platform && touch.campaignId ? names?.get(`${touch.platform}:campaign:${touch.campaignId}`) : null) ?? s.campaign;
  const ref = (() => { try { return s.referrer ? new URL(s.referrer).hostname : null; } catch { return null; } })();
  const buyOrder = s.orderId ? orders.find((o) => o.id === s.orderId) ?? await safe(prisma.order.findUnique({ where: { id: String(s.orderId) }, select: { id: true, name: true, processedAt: true, channelName: true, netSales: true, discountCodes: true, cancelledAt: true, returns: true, lines: { where: { price: { gt: 0 } }, select: { title: true, quantity: true } } } })) : null;
  const visit = [
    `When: ${when(new Date(s.startedAt))} (store time, ${STORE_TZ})`,
    `Device: ${s.device ?? "unknown"} · ${s.browser ?? "?"}${s.os ? ` · ${s.os}` : ""}`,
    `Location: ${[s.region, s.country].filter(Boolean).join(", ") || "unknown"}`,
    `Came from: ${channelLabel(s.channel)}${s.source ? ` (source ${s.source}${s.medium ? `, medium ${s.medium}` : ""})` : ""}${campaign ? `, campaign “${campaign}”` : ""}${ad ? `, ad “${ad}”` : ""}${ref ? `, referrer ${ref}` : ""}`,
    `Landed on: ${s.landingPage ? safePath(s.landingPage) : "/"}; last page: ${s.exitPath ? safePath(s.exitPath) : "same"}`,
    `Length: ${dur(s.engagedMs)} active over ${mmss(new Date(s.endedAt).getTime() - start)} start to end, ${s.pageviews} page views`,
    `Furthest step: ${stepName(s.maxStep)}. Result: ${OUTCOME[out].label}${buyOrder ? `, order ${buyOrder.name} for ${money(buyOrder.netSales)} (${buyOrder.lines.map((l) => `${l.quantity} × ${l.title}`).join(", ")})${buyOrder.discountCodes.length ? `, code ${buyOrder.discountCodes.join(", ")}` : ""}` : ""}`,
    `Counted by the pixel: ${s.rageClicks} rage clicks, ${s.deadClicks} dead clicks, ${s.errors} page errors`,
    flags.length ? `Flagged because: ${flags.map((k) => FLAG_BY_KEY[k].why).join(" ")}` : "",
    s.recorded ? "" : "No screen recording exists for this visit; use the step list only.",
  ].filter(Boolean).join("\n");

  // ---------------------------------------------------------------- step list
  const seenErr = new Set<string>();
  const steps: string[] = [];
  for (const e of events) {
    if (e.type === "js_error") { const k = `${e.path}|${s_((e.props as Record<string, unknown>)?.msg)}`; if (seenErr.has(k)) continue; seenErr.add(k); }
    const line = pixelLine(e, start);
    if (line) steps.push(line);
  }
  const stepText = steps.slice(0, 400).join("\n") + (steps.length > 400 ? `\n(${steps.length - 400} more steps left out)` : "");

  // ---------------------------------------------------------------- other visits
  const before = (others?.sessions ?? []).filter((o) => o.id !== sessionId);
  const otherText = before.length ? before.slice(0, 25).map((o) => {
    const t = new Date(o.startedAt).getTime();
    return `${t < start ? `${ago(start - t)} before` : `${ago(t - start)} after`}: ${channelLabel(o.channel)}${o.campaign ? ` (${o.campaign})` : ""}, landed on ${o.landingPage ? safePath(o.landingPage) : "/"}, ${o.pageviews} pages, ${dur(o.engagedMs)} active, ${OUTCOME[outcomeOf(o)].label}${o.revenue ? ` ${money(o.revenue)}` : ""}${o.rageClicks ? `, ${o.rageClicks} rage clicks` : ""}`;
  }).join("\n") : "None. This is the only visit we have seen from this shopper.";
  const firstSeen = visitor?.firstSeen ? `First seen ${ago(start - visitor.firstSeen.getTime())} before this visit${visitor.firstChannel ? `, from ${channelLabel(visitor.firstChannel)}` : ""}.` : "";

  // ---------------------------------------------------------------- order history
  let history = "";
  if (cust) {
    const prior = orders.filter((o) => o.processedAt.getTime() < start && o.id !== s.orderId);
    const products = new Map<string, number>();
    for (const o of prior) for (const l of o.lines) products.set(l.title, (products.get(l.title) ?? 0) + l.quantity);
    history = [
      `Customer since ${cust.firstOrderAt ? when(cust.firstOrderAt) : "unknown"}${cust.firstChannel ? `, first order came from ${channelLabel(cust.firstChannel)}` : ""}. ${cust.ordersCount} orders in total, ${money(cust.totalSpent)} spent.`,
      prior.length ? `Last order before this visit: ${ago(start - prior[0].processedAt.getTime())} earlier.` : "No orders before this visit.",
      products.size ? `Usually buys: ${[...products].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t, q]) => `${t} (${q})`).join(", ")}` : "",
      cust.tags.length ? `Shopify tags: ${cust.tags.slice(0, 8).join(", ")}` : "",
      ...orders.slice(0, 10).map((o) => `- ${o.name} on ${when(o.processedAt)} via ${o.channelName}: ${money(o.netSales)}, ${o.lines.map((l) => `${l.quantity} × ${l.title}`).join(", ")}${o.discountCodes.length ? `, code ${o.discountCodes.join(", ")}` : ""}${o.cancelledAt ? " (cancelled)" : ""}${n(o.returns) > 0 ? ` (refunded ${money(o.returns)})` : ""}`),
    ].filter(Boolean).join("\n");
  } else {
    history = visitor?.person?.emailHash ? "We know this shopper's email (they signed up or typed it somewhere), but they have no orders on record." : "No orders on record, and we don't know who they are (anonymous).";
  }

  // ---------------------------------------------------------------- how this compares
  const compare = await safe(benchmarks(s, events));

  const sections: [string, string][] = [
    ["THE VISIT", visit],
    ["STEP LIST FROM THE TRACKING PIXEL (m:ss from the start of the visit)", stepText || "No steps logged."],
    ["WHAT THE SCREEN RECORDING SHOWS (m:ss from the start of the visit)", recording?.text || (s.recorded ? "The recording could not be read." : "No recording.")],
    ["THIS SHOPPER'S OTHER VISITS", `${firstSeen}\n${otherText}`.trim()],
    ["ORDER HISTORY", history],
    ["HOW THIS COMPARES (all real visitors, last 14 days)", compare ?? "Not available."],
  ];
  const text = sections.map(([h, b]) => `## ${h}\n${b}`).join("\n\n");
  return { text, sizes: Object.fromEntries(sections.map(([h, b]) => [h.split(" (")[0], b.length])), visitorId: s.visitorId, recorded: Boolean(recording), start };
}

/** Store-wide numbers that tell whether what happened here is normal: same channel and device, the pages visited, the errors and rage clicks seen. */
async function benchmarks(s: { channel: string; device: string | null; startedAt: Date }, events: Ev[]) {
  const to = new Date(), from = new Date(to.getTime() - 14 * 86_400_000);
  const win = Prisma.sql`s."startedAt" >= ${from} AND s."startedAt" < ${to} AND ${HUMAN}`;
  const mobile = s.device === "mobile" || s.device === "tablet";
  const devSql = mobile ? Prisma.sql`s.device IN ('mobile','tablet')` : Prisma.sql`s.device = 'desktop'`;
  const paths = [...new Set(events.filter((e) => e.type === "page_view" && e.path).map((e) => e.path!))].slice(0, 6);
  const msgs = [...new Set(events.filter((e) => e.type === "js_error").map((e) => s_((e.props as Record<string, unknown>)?.msg)).filter(Boolean))].slice(0, 4);
  const rages = [...new Map(events.filter((e) => e.type === "rage_click" || e.type === "dead_click").map((e) => { const p = (e.props ?? {}) as Record<string, unknown>; return [`${e.type}|${s_(p.el)}|${s_(p.text)}`, { type: e.type, el: s_(p.el), text: s_(p.text) }]; })).values()].slice(0, 3);
  const T = 8000;
  type R = Record<string, unknown>;
  const [all, same, pages, errs, rg] = await Promise.all([
    safe(timedQuery<R>(Prisma.sql`SELECT COUNT(*)::int v, COUNT(*) FILTER (WHERE s."maxStep" >= 10)::int b, COUNT(*) FILTER (WHERE s."maxStep" >= 4)::int c, COUNT(*) FILTER (WHERE s."maxStep" >= 6)::int k FROM "WebSession" s WHERE ${win}`, T)),
    safe(timedQuery<R>(Prisma.sql`SELECT COUNT(*)::int v, COUNT(*) FILTER (WHERE s."maxStep" >= 10)::int b, COUNT(*) FILTER (WHERE s."maxStep" >= 4)::int c, percentile_cont(0.5) WITHIN GROUP (ORDER BY s."engagedMs") med FROM "WebSession" s WHERE ${win} AND s.channel = ${s.channel} AND ${devSql}`, T)),
    paths.length ? safe(timedQuery<R>(Prisma.sql`
      SELECT e.path, COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'page_view')::int views,
             COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'rage_click')::int rage,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>'lcp')::float) FILTER (WHERE e.type = 'web_vitals' AND e.props->>'lcp' IS NOT NULL) lcp,
             (SELECT COUNT(*) FROM "WebSession" s WHERE ${win} AND s."exitPath" = e.path AND s."maxStep" < 10)::int exits
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.path IN (${Prisma.join(paths)}) AND e.ts >= ${from} AND e.type IN ('page_view','rage_click','web_vitals') AND ${win}
       GROUP BY e.path`, T)) : Promise.resolve(null),
    msgs.length ? safe(timedQuery<R>(Prisma.sql`
      SELECT e.props->>'msg' msg, COUNT(DISTINCT e."sessionId")::int v, COUNT(DISTINCT e."sessionId") FILTER (WHERE s."maxStep" >= 10)::int b
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type = 'js_error' AND e.ts >= ${from} AND e.props->>'msg' IN (${Prisma.join(msgs)}) AND ${win} GROUP BY 1`, T)) : Promise.resolve(null),
    rages.length ? safe(Promise.all(rages.map((r) => timedQuery<R>(Prisma.sql`
      SELECT COUNT(DISTINCT e."sessionId")::int v, COUNT(DISTINCT e."sessionId") FILTER (WHERE s."maxStep" >= 10)::int b
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type = ${r.type} AND e.ts >= ${from} AND e.props->>'el' = ${r.el} AND COALESCE(e.props->>'text', '') = ${r.text} AND ${win}`, T).then((x) => ({ ...r, row: x[0] }))))) : Promise.resolve(null),
  ]);
  const lines: string[] = [];
  const a = all?.[0], m = same?.[0];
  if (a) lines.push(`All visits: ${n(a.v).toLocaleString()}; ${pct(n(a.c), n(a.v))} added to cart, ${pct(n(a.k), n(a.v))} started checkout, ${pct(n(a.b), n(a.v))} bought.`);
  if (m) lines.push(`Visits like this one (${channelLabel(s.channel)}, ${mobile ? "phone/tablet" : "desktop"}): ${n(m.v).toLocaleString()}; ${pct(n(m.c), n(m.v))} added to cart, ${pct(n(m.b), n(m.v))} bought; typical active time ${dur(n(m.med))}.`);
  for (const p of pages ?? []) lines.push(`Page ${p.path}: ${n(p.views).toLocaleString()} visits; ${pct(n(p.exits), n(p.views))} left the site from it without buying; ${pct(n(p.rage), n(p.views))} rage-clicked on it${p.lcp == null ? "" : `; slowest quarter wait ${(n(p.lcp) / 1000).toFixed(1)}s or more for the main content`}.`);
  for (const e of errs ?? []) if (n(e.v) > 1) lines.push(`Error “${maskText(String(e.msg)).replace(/^Uncaught /, "").slice(0, 120)}”: hit ${n(e.v).toLocaleString()} visits, ${pct(n(e.b), n(e.v))} of them bought.`);
  for (const r of rg ?? []) if (r.row && n(r.row.v) > 1) lines.push(`${r.type === "rage_click" ? "Rage clicks" : "Dead clicks"} on ${elementLabel(maskText(r.text), r.el)}: ${n(r.row.v).toLocaleString()} visits, ${pct(n(r.row.b), n(r.row.v))} of them bought.`);
  return lines.join("\n") || null;
}

// ------------------------------------------------------------------ the model call
const SYSTEM = `You review single visits to Syruvia's online store (syruvia.com, a Shopify store selling flavored syrups, regular and sugar free, plus bundles and pumps) for the owners. You get everything the store's own tracking knows about one visit and write a clear breakdown of what happened and what went wrong.

What you get:
- THE VISIT: device, source, length and result.
- STEP LIST: what the tracking pixel logged, with times as m:ss from the start of the visit. Rage click = the same spot clicked many times fast. Dead click = clicked something that looks clickable and nothing happened. Page errors come from the theme's code; many fire on every page and do no harm on their own.
- WHAT THE SCREEN RECORDING SHOWS: a written account of the video (what was on each page, what they clicked or tapped, popups and messages that appeared, cart changes, scrolling, pauses). Same m:ss clock.
- OTHER VISITS and ORDER HISTORY for the same shopper.
- HOW THIS COMPARES: store-wide numbers for the last 14 days, so you can tell an odd visit from a normal one and say how many others hit the same problem.

Limits of the data, keep them in mind:
- The video starts when the visitor first scrolls or taps, so the first seconds of a visit can be missing. Checkout and account pages are never recorded; for checkout only the steps are known.
- Typed text is hidden (except search). "No movement" can mean reading, deciding or being away.
- Most visits that don't buy are just people looking. Don't invent a website problem when the data shows normal browsing; say plainly that nothing went wrong, and use area "shopper" for reasons that are about the shopper (price shopping, just browsing, distracted).
- Use only what is in the data. When a reason is a guess, say so once and say what would confirm it.

How to write: for busy owners who are not technical. Short, plain sentences. Say what a person would say out loud: "They tapped Add to cart three times and nothing happened" rather than element names or code. Name buttons by their words. Times go in as m:ss in text, and as seconds in the "at" fields. Put the most costly problem first. Give fixes the store can act on. Keep it short: the whole breakdown should take under a minute to read, so leave out anything that does not change what the store should do. No filler, no praise, no chatbot phrases (delve, insights, leverage, robust, overall, it's worth noting), no emojis, no long dashes.`;

export const ANALYSIS_MODEL = MODELS.opus;

/** Runs one breakdown and saves it. Safe to call again: a finished breakdown is replaced. */
export async function analyzeVisit(sessionId: string, opts: { requestedBy?: string | null; speed?: "fast" | "standard" } = {}): Promise<AnalysisRow | null> {
  const dossier = await visitDossier(sessionId);
  if (!dossier) return null;
  await prisma.sessionAnalysis.upsert({
    where: { sessionId },
    create: { sessionId, visitorId: dossier.visitorId, status: "running", model: ANALYSIS_MODEL, requestedBy: opts.requestedBy ?? null, sent: dossier.sizes },
    update: { status: "running", error: null, model: ANALYSIS_MODEL, requestedBy: opts.requestedBy ?? null, sent: dossier.sizes },
  });
  const client = await chatClient();
  // Standard speed and medium effort: about a third of the cost of fast + high (Meilech, 2026-12-15).
  let speed: "fast" | "standard" = opts.speed ?? "standard";
  const t0 = Date.now();
  try {
    let msg;
    for (;;) {
      try {
        msg = await client.beta.messages.parse({
          model: ANALYSIS_MODEL,
          ...(speed === "fast" ? { speed: "fast" as const } : {}),
          max_tokens: 16000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: "medium", format: betaZodOutputFormat(VisitReport) },
          system: SYSTEM,
          messages: [{ role: "user", content: `Here is one visit. Write the breakdown.\n\n${dossier.text}` }],
        }, speed === "fast" ? { maxRetries: 0 } : undefined);
        break;
      } catch (e) {
        if (speed === "fast" && fastUnavailable(e)) { speed = "standard"; continue; }
        throw e;
      }
    }
    const cost = costOf(ANALYSIS_MODEL, speed, msg.usage);
    console.log(`[visit-analysis] ${JSON.stringify({ sessionId, ms: Date.now() - t0, speed, stop: msg.stop_reason, input: msg.usage.input_tokens, output: msg.usage.output_tokens, cost: Number(cost.toFixed(4)), sizes: dossier.sizes })}`);
    if (msg.stop_reason === "refusal" || !msg.parsed_output) {
      await prisma.sessionAnalysis.update({ where: { sessionId }, data: { status: "failed", speed, error: msg.stop_reason === "max_tokens" ? "The breakdown got too long and was cut off. Try again." : "Claude could not write a breakdown for this visit.", inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens, costUsd: cost } });
    } else {
      await prisma.sessionAnalysis.update({ where: { sessionId }, data: { status: "done", speed, report: msg.parsed_output as unknown as Prisma.InputJsonValue, inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens, costUsd: cost, error: null } });
    }
  } catch (e) {
    console.error("visit analysis", e);
    await prisma.sessionAnalysis.update({ where: { sessionId }, data: { status: "failed", error: friendlyError(e) } }).catch(() => {});
  }
  return getAnalysis(sessionId);
}

