// The visit breakdown: on request, Claude reads one website visit and writes what happened and
// what went wrong. It gets the recording (as a written account, see recording-digest.ts), every
// step the pixel logged, the shopper's other visits and order history, and how the pages and
// errors in this visit do for everyone else. Nothing runs automatically; flags.ts suggests which
// visits are worth it.
//
// What is sent: no names, emails, phone numbers or addresses. The shopper is "this shopper".
// Typed text is starred (a search keeps its words) and account pages are left out before the recording is read (HideTyped).
import { gunzipSync } from "node:zlib";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { channelLabel } from "../channels";
import { chatClient, fastUnavailable, friendlyError, MODELS } from "../chat/run";
import { prisma } from "../db";
import { FUNNEL } from "../events";
import { gently, recordingLine } from "../gentle";
import { adNames, sessionsFor } from "../records";
import { cached, timedQuery } from "../timed";
import { STORE_TZ } from "../tz";
import { HUMAN, dur, elementLabel, n, outcomeOf, OUTCOME } from "./common";
import { AUTO_CODE, typedCode } from "./checkout-screen";
import { FLAG_BY_KEY, sessionMarks } from "./flags";
import { HideTyped, isAccountPath } from "./record-privacy";
import { RecordingDigest, maskText, mmss, safePath, type RrEvent } from "./recording-digest";
import { sessionDetail } from "./queries";
import { visitSearches } from "./visit-search";
import { unusable, withSchemaRetry } from "../structured";

// ------------------------------------------------------------------ the report
// Meilech, 2026-12-15: a short story of the visit and a few key points, told the way a person
// would explain it out loud (full sentences, everyday words), then what to do. Under a page.
const Point = z.object({
  text: z.string().describe("Two or three complete, plain sentences: what happened, and why it matters to the store."),
  kind: z.enum(["problem", "good", "note"]).describe("problem = something that got in their way; good = something that worked; note = useful background"),
  at: z.number().nullable().describe("Seconds from the start of the visit where this can be seen in the recording, or null"),
});
export const VisitReport = z.object({
  story: z.string().describe("Two short paragraphs separated by a blank line. First: who this shopper was, what they came to do, and the most likely reason they did or didn't buy, said up front. Second: how the visit went, in order, with the facts behind that reason."),
  points: z.array(Point).describe("3 or 4 key points. The first is the reason they left (or the biggest thing in their way) and the evidence for it; then the rest, most important first."),
  fix: z.string().nullable().describe("What the store should do about it, in one or two plain sentences, most valuable first. null if nothing went wrong on the store's side."),
});
export type VisitReportT = z.infer<typeof VisitReport>;

/** Reads a saved report. Breakdowns made before 2026-12-15 17:30Z used a longer layout; turn those into the short one. */
function toReport(raw: unknown): VisitReportT | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.story === "string") return r as unknown as VisitReportT;
  type Old = { headline?: string; verdict?: string; problems?: { title: string; at: number | null }[]; wentWell?: string[]; nextSteps?: string[] };
  const o = r as Old;
  const points = [
    ...(o.problems ?? []).map((p) => ({ text: p.title, kind: "problem" as const, at: p.at ?? null })),
    ...(o.wentWell ?? []).map((w) => ({ text: w, kind: "good" as const, at: null })),
  ].slice(0, 5);
  return { story: [o.headline, o.verdict].filter(Boolean).join("\n\n"), points, fix: o.nextSteps?.[0] ?? null };
}

export type AnalysisRow = { sessionId: string; status: "running" | "done" | "failed"; createdAt: Date; updatedAt: Date; model: string | null; speed: string | null; report: VisitReportT | null; costUsd: number | null; error: string | null; requestedBy: string | null };

export async function getAnalysis(sessionId: string): Promise<AnalysisRow | null> {
  try {
    const a = await prisma.sessionAnalysis.findUnique({ where: { sessionId } });
    if (!a) return null;
    return { sessionId: a.sessionId, status: a.status as AnalysisRow["status"], createdAt: a.createdAt, updatedAt: a.updatedAt, model: a.model, speed: a.speed, report: toReport(a.report), costUsd: a.costUsd == null ? null : Number(a.costUsd), error: a.error, requestedBy: a.requestedBy };
  } catch { return null; } // table not there yet
}

// ------------------------------------------------------------------ cost
/** $ per million tokens: input, output. Cache writes cost 1.25x input; cache reads 0.05x. Fast mode doubles everything. */
const PRICE: Record<string, [number, number]> = { "claude-opus-5-6": [4, 20], "claude-opus-5-5": [4, 20], "claude-fable-5-2": [8, 40] };
export function costOf(model: string, speed: string, u: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }) {
  const [i, o] = PRICE[model] ?? PRICE["claude-opus-5-6"];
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
const checkoutMoney = (p: Record<string, unknown>) => {
  const parts = [typeof p.items === "number" ? `${p.items} items` : "", typeof p.subtotal === "number" ? `subtotal ${money(p.subtotal)}` : "", typeof p.shipping === "number" ? (p.shipping === 0 ? "shipping free" : `shipping ${money(p.shipping)}`) : "", typeof p.value === "number" ? `total ${money(p.value)} before tax` : ""].filter(Boolean);
  const codes = ckCodes(p);
  if (codes.length) parts.push(`discounts ${codes.join(", ")}${typeof p.off === "number" && p.off > 0 ? ` (${money(p.off)} off)` : ""}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
};
const CO_STEPS: [string, string][] = [["checkout_contact_info_submitted", "entered their email or phone"], ["checkout_address_info_submitted", "entered their address"], ["checkout_shipping_info_submitted", "chose shipping"], ["payment_info_submitted", "entered payment"], ["checkout_completed", "paid"]];
const isCheckout = (t: string) => t.startsWith("checkout_") || t.startsWith("ck_") || t === "payment_info_submitted";

// Checkout field names in words (same words as the visit page). Personal details (email, name, address,
// phone) are never sent to Claude, only which field was filled; card and password fields arrive hidden.
const CK_FIELDS: [RegExp, string][] = [
  [/reduction|discount|gift.?card|coupon/i, "discount code"], [/email/i, "email"], [/phone/i, "phone"], [/first.?name/i, "first name"], [/last.?name/i, "last name"],
  [/address1|street/i, "address"], [/address2|apartment/i, "apartment"], [/city/i, "city"], [/zone|province|state/i, "state"], [/zip|postal/i, "ZIP code"],
  [/country/i, "country"], [/company/i, "company"], [/shipping.?(rate|method|line)|delivery/i, "shipping option"], [/marketing|newsletter|accepts/i, "email offers box"],
  [/save.?(info|my)|remember/i, "save my info box"], [/billing/i, "billing address"], [/tip/i, "tip"],
];
const SHOW_VALUE = new Set(["discount code", "country", "state", "shipping option", "email offers box", "save my info box", "tip"]);
const ckField = (p: Record<string, unknown>) => { const k = `${s_(p.id)} ${s_(p.name)}`; for (const [re, name] of CK_FIELDS) if (re.test(k)) return name; return "a field"; };
const ckCodes = (p: Record<string, unknown>) => (Array.isArray(p.codes) ? (p.codes as unknown[]).map(String).filter(Boolean) : []);

/** A plain account of the checkout part of the visit, which the video can't show. */
export function checkoutStory(events: Ev[], start: number, shop: { codes: string[]; total: number | null } | null): string | null {
  const co = events.filter((e) => isCheckout(e.type));
  if (!co.length) return null;
  const at = (e: Ev | Date) => mmss((e instanceof Date ? e : e.ts).getTime() - start);
  const first = co.find((e) => e.type === "checkout_started") ?? co[0];
  const last = co[co.length - 1];
  const done = new Set(co.map((e) => e.type));
  const pageLoads = co.filter((e) => e.type === "ck_page").length;
  const loads = pageLoads || co.filter((e) => e.type === "checkout_started").length;
  const lines = [`Opened checkout at ${at(first)}${checkoutMoney((first.props ?? {}) as Record<string, unknown>)}.`];
  const did = CO_STEPS.filter(([k]) => done.has(k)).map(([, l]) => l);
  const not = CO_STEPS.filter(([k]) => !done.has(k)).map(([, l]) => l);
  lines.push(did.length ? `In checkout they ${did.join(", ")}.` : "They never finished the first checkout step: no email, phone or address was entered.");
  if (did.length && !done.has("checkout_completed") && not.length) lines.push(`They did not get to: ${not.join(", ")}.`);
  if (loads > 1) lines.push(`The checkout page loaded ${loads} times (it reloads after signing in, going back, or changing the cart or a code).`);
  const signIn = events.find((e) => e.type === "identify" && s_((e.props as Record<string, unknown>)?.form) === "login" && e.ts.getTime() >= first.ts.getTime() - 5000 && e.ts.getTime() <= last.ts.getTime() + 20_000);
  if (signIn) lines.push(signIn.ts > last.ts
    ? `They became signed in to their customer account at ${at(signIn)}, right as they left checkout, so they most likely signed in from the checkout page and ended up back on the store.`
    : `They signed in to their customer account at ${at(signIn)}, while they were in checkout.`);
  events.forEach((e, i) => {
    const c = typedCode(events, i);
    if (!c) return;
    const what = c.code ? `typed the discount code “${maskText(c.code).slice(0, 40)}” at checkout` : "typed something in the discount code box at checkout (Shopify doesn't pass on what)";
    const next = c.result === "accepted" ? " and it was applied."
      : c.result === "refused" ? `, and Shopify refused it: “${maskText(c.msg).slice(0, 160)}”`
      : !c.code ? "; we can't tell whether it was accepted."
      : co.some((x) => x.ts > e.ts && ckCodes((x.props ?? {}) as Record<string, unknown>).length) ? ", but it never showed up among the checkout's discounts afterwards, so it was most likely rejected." : "; we can't tell whether it was accepted.";
    lines.push(`At ${at(e)} they ${what}${next}`);
  });
  const errs = co.filter((e) => e.type === "ck_error");
  if (errs.length) lines.push(`An app inside checkout broke ${errs.length} time${errs.length === 1 ? "" : "s"} (first at ${at(errs[0])}).`);
  if (shop?.codes.length) lines.push(`Discount codes on the checkout, from Shopify: ${shop.codes.map((c) => (AUTO_CODE.test(c) ? `${c} (added automatically by the 3-pack builder)` : c)).join(", ")}.`);
  else if (shop) lines.push("Shopify shows no discount code on the checkout.");
  if (shop?.total != null) lines.push(`Shopify's checkout total: ${money(shop.total)}.`);
  if (!done.has("checkout_completed")) {
    const back = events.find((e) => e.type === "page_view" && e.ts > last.ts && !(e.path ?? "").startsWith("/checkouts"));
    const firstCo = first.ts.getTime();
    if (back) {
      const after = events.filter((e) => e.ts >= back.ts);
      const pages = after.filter((e) => e.type === "page_view").length;
      const returned = after.some((e) => e.type === "checkout_started");
      lines.push(`Their last checkout activity was at ${at(last)}. At ${at(back)} (${Math.round((back.ts.getTime() - last.ts.getTime()) / 1000)} seconds later) they were back on the store, on ${back.path ? safePath(back.path) : "a page"}. They had spent about ${dur(last.ts.getTime() - firstCo)} in checkout before that.`);
      lines.push(`After leaving checkout they opened ${pages} page${pages === 1 ? "" : "s"} and ${returned ? "went back to checkout later" : "never went back to checkout"}.`);
    } else lines.push(`Their last checkout activity was at ${at(last)}, about ${dur(last.ts.getTime() - firstCo)} after they opened it. Nothing after that: they closed checkout or left the site from there.`);
  }
  lines.push("Checkout pages are never on video, so beyond these facts we don't know what they saw there (taxes, delivery dates, payment options).");
  return lines.join("\n");
}
export function pixelLine(e: Ev, start: number): string | null {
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
    case "discount_tried": return AUTO_CODE.test(s_(p.code))
      ? `${at} The 3-pack builder applied its own pack discount code automatically (${s_(p.code)}); the shopper did not type it`
      : `${at} Discount code ${s_(p.code)} was applied to the cart (typed in, from a link, or by an app)${p.ok === false ? " and was rejected" : ""}`;
    case "checkout_started": return `${at} Opened checkout${checkoutMoney(p)}`;
    case "ck_page": return `${at} Checkout page loaded`;
    case "ck_click": {
      const what = maskText(s_(p.value) || s_(p.name) || s_(p.id) || (s_(p.href) ? "a link" : s_(p.tag) || "something")).slice(0, 60);
      return `${at} Checkout: clicked ${what}${s_(p.href) ? ` → ${safePath(s_(p.href))}` : ""}`;
    }
    case "ck_field": {
      const f = ckField(p);
      if (s_(p.act) === "focus") return `${at} Checkout: tapped into the ${f} field`;
      if (p.hidden) return `${at} Checkout: filled in a card or password field (value never recorded)`;
      if (s_(p.act) === "filled") {
        const names = p.fields && typeof p.fields === "object" ? [...new Set(Object.keys(p.fields).map((id) => ckField({ id })))] : [];
        return names.length ? `${at} Checkout: these were on the form without typing (autofill or saved): ${names.join(", ")}` : null;
      }
      const v = maskText(s_(p.value)).slice(0, 60);
      if (!v && f === "discount code") return `${at} Checkout: typed in the discount code box`;
      if (!v) return `${at} Checkout: cleared the ${f} field`;
      return SHOW_VALUE.has(f) ? `${at} Checkout: ${f === "discount code" ? `typed discount code “${v}”` : `set ${f} to “${v}”`}` : `${at} Checkout: filled in their ${f}`;
    }
    case "ck_submit": {
      const fields = Array.isArray(p.fields) ? [...new Set((p.fields as Record<string, unknown>[]).map(ckField))].slice(0, 6) : [];
      return `${at} Checkout: sent a form${fields.length ? ` (${fields.join(", ")})` : ""}`;
    }
    case "ck_error": return `${at} Checkout: an app inside checkout broke${s_(p.ext) ? ` (${maskText(s_(p.ext)).slice(0, 60)})` : ""}${s_(p.msg) ? `: ${maskText(s_(p.msg)).slice(0, 140)}` : ""}`;
    case "identify": return s_(p.form) === "login" ? `${at} Signed in to their customer account` : s_(p.form) ? `${at} Typed their email into a ${s_(p.form)} form` : null;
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

/** Reads the stored recording a few chunks at a time, one recording at a time and with rests (see gentle.ts). */
async function readRecording(sessionId: string, start: number): Promise<RecordingDigest | null> {
  return recordingLine(async () => {
    const digest = new RecordingDigest(start);
    const hide = new HideTyped();
    let skip = 0, bytes = 0, page = -1, keep = false;
    while (bytes < 25_000_000) {
      const chunks = await prisma.replayChunk.findMany({ where: { sessionId }, orderBy: [{ page: "asc" }, { seq: "asc" }], select: { page: true, seq: true, path: true, data: true }, skip, take: 10 });
      if (!chunks.length) break;
      await gently(chunks, (c) => {
        // A page is read from its full copy on (chunk 0, or a copy the recorder sent again later). Changes
        // before any copy are left out: they would be read against the previous page.
        if (c.page !== page) { page = c.page; keep = c.seq === 0; hide.reset(); }
        bytes += c.data.length;
        if (isAccountPath(c.path)) return; // name, address and orders on screen
        try {
          let evs = JSON.parse(gunzipSync(c.data).toString("utf8")) as RrEvent[];
          if (!Array.isArray(evs)) return;
          evs.sort((a, b) => a.timestamp - b.timestamp);
          if (!keep) {
            const k = evs.findIndex((e) => e?.type === 2);
            if (k < 0) return;
            keep = true;
            evs = evs.slice(k > 0 && evs[k - 1]?.type === 4 ? k - 1 : k);
          }
          digest.add(hide.apply(evs));
        } catch { /* skip a damaged chunk */ }
      });
      skip += chunks.length;
    }
    return digest.pageCount ? digest : null;
  });
}

/** Shopify's own record of this visit's checkout (codes, total), once the abandoned-checkout sync has it. */
async function shopifyCheckout(sessionId: string): Promise<{ codes: string[]; total: number | null } | null> {
  try {
    const rows = await prisma.$queryRaw<{ codes: string[] | null; total: unknown }[]>`SELECT "discountCodes" AS codes, total FROM "ShopifyCheckout" WHERE "sessionId" = ${sessionId} ORDER BY "updatedAt" DESC LIMIT 1`;
    return rows[0] ? { codes: rows[0].codes ?? [], total: rows[0].total == null ? null : n(rows[0].total) } : null;
  } catch { return null; } // table not there yet
}

async function safe<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch (e) { console.error("visit analysis lookup", e); return null; }
}

/** Everything about one visit, written out for the model, plus the size of each part. */
/** compact: a shorter version for analyzing several visits together (shorter recording account and step list, no store-wide comparison). */
export async function visitDossier(sessionId: string, opts: { compact?: boolean } = {}) {
  const compact = Boolean(opts.compact);
  const d = await sessionDetail(sessionId);
  if (!d) return null;
  const s = d.session as typeof d.session & { referrer: string | null; region: string | null; source: string | null; medium: string | null };
  const start = new Date(s.startedAt).getTime();
  const events = await prisma.event.findMany({ where: { sessionId, type: { notIn: ["scroll", "engaged", "session_start"] } }, orderBy: [{ ts: "asc" }, { id: "asc" }], take: 1500, select: { ts: true, type: true, path: true, props: true } });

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
  const campaign = s.campaignName ?? (touch?.platform && touch.campaignId ? names?.get(`${touch.platform}:campaign:${touch.campaignId}`) : null) ?? s.campaign;
  const adGroup = s.adGroupName ?? null;
  const ref = (() => { try { return s.referrer ? new URL(s.referrer).hostname : null; } catch { return null; } })();
  const buyOrder = s.orderId ? orders.find((o) => o.id === s.orderId) ?? await safe(prisma.order.findUnique({ where: { id: String(s.orderId) }, select: { id: true, name: true, processedAt: true, channelName: true, netSales: true, discountCodes: true, cancelledAt: true, returns: true, lines: { where: { price: { gt: 0 } }, select: { title: true, quantity: true } } } })) : null;
  const gs = (await safe(visitSearches([String(s.id)])))?.get(String(s.id));
  const visit = [
    `When: ${when(new Date(s.startedAt))} (store time, ${STORE_TZ})`,
    `Device: ${s.device ?? "unknown"} · ${s.browser ?? "?"}${s.os ? ` · ${s.os}` : ""}`,
    `Location: ${[s.region, s.country].filter(Boolean).join(", ") || "unknown"}`,
    `Came from: ${channelLabel(s.channel)}${s.source ? ` (source ${s.source}${s.medium ? `, medium ${s.medium}` : ""})` : ""}${campaign ? `, campaign “${campaign}”` : ""}${adGroup ? `, ${s.channel === "google_paid" ? "ad group" : "ad set"} “${adGroup}”` : ""}${ad ? `, ad “${ad}”` : ""}${ref ? `, referrer ${ref}` : ""}`,
    ...(gs && gs.terms.length ? [`Google search before this visit: ${gs.exact ? `“${gs.terms[0].q}” (known exactly)` : `likely one of ${gs.terms.slice(0, 3).map((t) => `“${t.q}”`).join(", ")} (Google doesn't say which)`}`] : gs?.keyword ? [`Google ad keyword clicked: “${gs.keyword}”`] : []),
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
  const coTokens = new Set<string>();
  for (const e of events) {
    if (e.type === "checkout_started") {
      const tok = s_((e.props as Record<string, unknown>)?.token);
      if (tok && coTokens.has(tok)) { steps.push(`${mmss(e.ts.getTime() - start)} The checkout page loaded again (same checkout)`); continue; }
      if (tok) coTokens.add(tok);
    }
    if (e.type === "js_error") { const k = `${e.path}|${s_((e.props as Record<string, unknown>)?.msg)}`; if (seenErr.has(k)) continue; seenErr.add(k); }
    const line = pixelLine(e, start);
    if (line) steps.push(line);
  }
  const maxSteps = compact ? 90 : 400;
  const stepText = steps.slice(0, maxSteps).join("\n") + (steps.length > maxSteps ? `\n(${steps.length - maxSteps} more steps left out)` : "");

  // ---------------------------------------------------------------- other visits
  const before = (others?.sessions ?? []).filter((o) => o.id !== sessionId);
  const otherText = before.length ? before.slice(0, compact ? 5 : 25).map((o) => {
    const t = new Date(o.startedAt).getTime();
    return `${t < start ? `${ago(start - t)} before` : `${ago(t - start)} after`}: ${channelLabel(o.channel)}${o.campaignName ?? o.campaign ? ` (${o.campaignName ?? o.campaign})` : ""}, landed on ${o.landingPage ? safePath(o.landingPage) : "/"}, ${o.pageviews} pages, ${dur(o.engagedMs)} active, ${OUTCOME[outcomeOf(o)].label}${o.revenue ? ` ${money(o.revenue)}` : ""}${o.rageClicks ? `, ${o.rageClicks} rage clicks` : ""}`;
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
  const compare = compact ? null : await safe(benchmarks(s, events));
  const shopCo = events.some((e) => isCheckout(e.type)) ? await shopifyCheckout(sessionId) : null;
  const checkout = checkoutStory(events, start, shopCo);

  const sections: [string, string][] = [
    ["THE VISIT", visit],
    ...(checkout ? [["WHAT HAPPENED AT CHECKOUT", checkout] as [string, string]] : []),
    ["STEP LIST FROM THE TRACKING PIXEL (m:ss from the start of the visit)", stepText || "No steps logged."],
    ["WHAT THE SCREEN RECORDING SHOWS (m:ss from the start of the visit)", recording?.text(compact ? 4_000 : 22_000) || (s.recorded ? "The recording could not be read." : "No recording.")],
    ["THIS SHOPPER'S OTHER VISITS", `${firstSeen}\n${otherText}`.trim()],
    ["ORDER HISTORY", history],
    ...(compact ? [] : [["HOW THIS COMPARES (all real visitors, last 14 days)", compare ?? "Not available."] as [string, string]]),
  ];
  const text = sections.map(([h, b]) => `## ${h}\n${b}`).join("\n\n");
  return { text, sizes: Object.fromEntries(sections.map(([h, b]) => [h.split(" (")[0], b.length])), visitorId: s.visitorId, recorded: Boolean(recording), start, recording: recording ? { text: recording.text(), pages: recording.pageCount } : null };
}

/**
 * Store-wide numbers that tell whether what happened here is normal: same channel and device, the pages visited, the
 * errors and rage clicks seen. Two weeks of visits barely change within the hour, so each figure is read once an hour
 * and shared: a hundred visits read in a row used to ask the database for the same counts a hundred times.
 */
async function benchmarks(s: { channel: string; device: string | null; startedAt: Date }, events: Ev[]) {
  const mobile = s.device === "mobile" || s.device === "tablet";
  const devSql = mobile ? Prisma.sql`s.device IN ('mobile','tablet')` : Prisma.sql`s.device = 'desktop'`;
  const paths = [...new Set(events.filter((e) => e.type === "page_view" && e.path).map((e) => e.path!))].slice(0, 6);
  const msgs = [...new Set(events.filter((e) => e.type === "js_error").map((e) => s_((e.props as Record<string, unknown>)?.msg)).filter(Boolean))].slice(0, 4);
  const rages = [...new Map(events.filter((e) => e.type === "rage_click" || e.type === "dead_click").map((e) => { const p = (e.props ?? {}) as Record<string, unknown>; return [`${e.type}|${s_(p.el)}|${s_(p.text)}`, { type: e.type, el: s_(p.el), text: s_(p.text) }]; })).values()].slice(0, 3);
  type R = Record<string, unknown>;
  const ask = (key: string, sql: (win: Prisma.Sql, from: Date) => Prisma.Sql) => safe(cached(`visit-bench:${key}`, 3_600_000, () => {
    const to = new Date(), from = new Date(to.getTime() - 14 * 86_400_000);
    return timedQuery<R>(sql(Prisma.sql`s."startedAt" >= ${from} AND s."startedAt" < ${to} AND ${HUMAN}`, from), 8000);
  }));
  const each = async <T,>(list: T[], one: (x: T) => Promise<R[] | null>) => (await Promise.all(list.map(one))).flatMap((x) => x ?? []);
  const [all, same, pages, errs, rg] = await Promise.all([
    ask("all", (win) => Prisma.sql`SELECT COUNT(*)::int v, COUNT(*) FILTER (WHERE s."maxStep" >= 10)::int b, COUNT(*) FILTER (WHERE s."maxStep" >= 4)::int c, COUNT(*) FILTER (WHERE s."maxStep" >= 6)::int k FROM "WebSession" s WHERE ${win}`),
    ask(`same:${s.channel}:${mobile}`, (win) => Prisma.sql`SELECT COUNT(*)::int v, COUNT(*) FILTER (WHERE s."maxStep" >= 10)::int b, COUNT(*) FILTER (WHERE s."maxStep" >= 4)::int c, percentile_cont(0.5) WITHIN GROUP (ORDER BY s."engagedMs") med FROM "WebSession" s WHERE ${win} AND s.channel = ${s.channel} AND ${devSql}`),
    each(paths, (path) => ask(`page:${path}`, (win, from) => Prisma.sql`
      SELECT e.path, COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'page_view')::int views,
             COUNT(DISTINCT e."sessionId") FILTER (WHERE e.type = 'rage_click')::int rage,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY (e.props->>'lcp')::float) FILTER (WHERE e.type = 'web_vitals' AND e.props->>'lcp' IS NOT NULL) lcp,
             (SELECT COUNT(*) FROM "WebSession" s WHERE ${win} AND s."exitPath" = e.path AND s."maxStep" < 10)::int exits
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.path = ${path} AND e.ts >= ${from} AND e.type IN ('page_view','rage_click','web_vitals') AND ${win}
       GROUP BY e.path`)),
    each(msgs, (msg) => ask(`error:${msg}`, (win, from) => Prisma.sql`
      SELECT e.props->>'msg' msg, COUNT(DISTINCT e."sessionId")::int v, COUNT(DISTINCT e."sessionId") FILTER (WHERE s."maxStep" >= 10)::int b
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type = 'js_error' AND e.ts >= ${from} AND e.props->>'msg' = ${msg} AND ${win} GROUP BY 1`)),
    Promise.all(rages.map((r) => ask(`click:${r.type}|${r.el}|${r.text}`, (win, from) => Prisma.sql`
      SELECT COUNT(DISTINCT e."sessionId")::int v, COUNT(DISTINCT e."sessionId") FILTER (WHERE s."maxStep" >= 10)::int b
        FROM "Event" e JOIN "WebSession" s ON s.id = e."sessionId"
       WHERE e.type = ${r.type} AND e.ts >= ${from} AND e.props->>'el' = ${r.el} AND COALESCE(e.props->>'text', '') = ${r.text} AND ${win}`).then((x) => ({ ...r, row: x?.[0] })))),
  ]);
  const lines: string[] = [];
  const a = all?.[0], m = same?.[0];
  if (a) lines.push(`All visits: ${n(a.v).toLocaleString()}; ${pct(n(a.c), n(a.v))} added to cart, ${pct(n(a.k), n(a.v))} started checkout, ${pct(n(a.b), n(a.v))} bought.`);
  if (m) lines.push(`Visits like this one (${channelLabel(s.channel)}, ${mobile ? "phone/tablet" : "desktop"}): ${n(m.v).toLocaleString()}; ${pct(n(m.c), n(m.v))} added to cart, ${pct(n(m.b), n(m.v))} bought; typical active time ${dur(n(m.med))}.`);
  for (const p of pages) lines.push(`Page ${p.path}: ${n(p.views).toLocaleString()} visits; ${pct(n(p.exits), n(p.views))} left the site from it without buying; ${pct(n(p.rage), n(p.views))} rage-clicked on it${p.lcp == null ? "" : `; slowest quarter wait ${(n(p.lcp) / 1000).toFixed(1)}s or more for the main content`}.`);
  for (const e of errs) if (n(e.v) > 1) lines.push(`Error “${maskText(String(e.msg)).replace(/^Uncaught /, "").slice(0, 120)}”: hit ${n(e.v).toLocaleString()} visits, ${pct(n(e.b), n(e.v))} of them bought.`);
  for (const r of rg) if (r.row && n(r.row.v) > 1) lines.push(`${r.type === "rage_click" ? "Rage clicks" : "Dead clicks"} on ${elementLabel(maskText(r.text), r.el)}: ${n(r.row.v).toLocaleString()} visits, ${pct(n(r.row.b), n(r.row.v))} of them bought.`);
  return lines.join("\n") || null;
}

// ------------------------------------------------------------------ the model call
/** What each part of a visit's data means and its limits (shared with the several-visits breakdown). */
export const DATA_GUIDE = `What you get:
- THE VISIT: device, source, length and result.
- WHAT HAPPENED AT CHECKOUT (only when they opened checkout): the order total and shipping when they walked in, which checkout steps they finished, what they clicked and which fields they filled (personal details are left out), discount codes typed and whether they were applied, errors, signing in, reloads, when they came back to the store and what they did after. Checkout is never on video, so this is the best evidence for why someone left there.
- STEP LIST: what the tracking pixel logged, with times as m:ss from the start of the visit. Rage click = the same spot clicked many times fast. Dead click = clicked something that looks clickable and nothing happened. Page errors come from the theme's code; many fire on every page and do no harm on their own.
- WHAT THE SCREEN RECORDING SHOWS: a written account of the video (what was on each page, what they clicked or tapped, popups and messages that appeared, cart changes, scrolling, pauses). Same m:ss clock.
- OTHER VISITS and ORDER HISTORY for the same shopper.
- HOW THIS COMPARES: store-wide numbers for the last 14 days, so you can tell an odd visit from a normal one and say how many others hit the same problem.

Limits of the data, keep them in mind:
- The video starts about 1 to 3 seconds after each page is usable, so the first seconds of a page can be missing. Checkout is never recorded; for checkout only the steps are known.
- Typed text is hidden (except search). "No movement" can mean reading, deciding or being away.
- Most visits that don't buy are just people looking. Don't invent a website problem when the data shows normal browsing; say plainly that nothing went wrong; reasons can be about the shopper (price shopping, just browsing, distracted).
- Use only what is in the data. When a reason is a guess, say so once and say what would confirm it.
- Discount codes that the 3-pack builder adds by itself are not codes the shopper tried.`;
/** Plain-language rules Meilech asked for (shared with the several-visits breakdown). */
export const PLAIN_RULES = `Never write in clipped notes or shorthand. Don't drop words like "the", "they" or "was". No technical terms (no "rage click", "dead click", "session", "conversion rate", "CTA", "element", "fortnight"); describe what the person did instead. No code or page addresses.

Bad (clipped, reads like notes): "Tapped + Add 5x on bundle page, nothing added. Same issue 212 visits this fortnight. Day 83 of reorder cycle."
Good (how a person talks): "They pressed the + Add button on Sugar Free Vanilla five times, and nothing was added to the bundle. 212 other visitors ran into the same problem in the last two weeks. They usually reorder about every 80 days, and it had been 83 days, so they came back right on time."

Times go in the "at" fields as seconds; leave them out of the sentences unless they help. Don't open with praise or "This visit...", and don't narrate your work ("I analyzed", "Based on the data"). No filler or chatbot words (delve, insights, leverage, robust, landscape, overall, it's worth noting, key takeaway), no emojis, no exclamation marks, no long dashes.`;
const SYSTEM = `You review single visits to Syruvia's online store (syruvia.com, a Shopify store selling flavored syrups, regular and sugar free, plus bundles and pumps) for the owners. You get everything the store's own tracking knows about one visit and write a clear breakdown of what happened and what went wrong.

${DATA_GUIDE}

Your main job is to explain why they didn't buy (or, if they bought, what nearly stopped them). Work it out from the evidence like a good shop assistant would: what were they doing right before they stopped? Did anything change just before (a price, shipping, a message, a popup, signing in, the checkout reloading)? How long did they hesitate, and where? What did they do afterwards (go back to a product, edit the cart, read ingredients, compare sizes or prices)? Name the single most likely reason in plain words, then say which facts point to it. If it is a guess, say so once and say what would confirm it. Only say they were distracted or just browsing when the facts really point that way, never as a fallback.

How to write: imagine a store manager explaining this visit to the owner out loud. Use full, natural sentences with all the small connecting words left in, and the everyday words a regular person would use ("pressed the button", "nothing was added", "in the last two weeks", "left without buying"). Start with why they left, tell the story in order, then pull out the key points, then say what to do. When you use a number, say what it means ("212 other visitors had the same problem in the last two weeks"). Aim for about 200 to 250 words in total: long enough to be clear, short enough to read in a minute.

${PLAIN_RULES}`;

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
        msg = await withSchemaRetry(() => client.beta.messages.parse({
          model: ANALYSIS_MODEL,
          ...(speed === "fast" ? { speed: "fast" as const } : {}),
          max_tokens: 16000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: "medium", format: betaZodOutputFormat(VisitReport) },
          system: SYSTEM,
          messages: [{ role: "user", content: `Here is one visit. Write the breakdown.\n\n${dossier.text}` }],
        }, speed === "fast" ? { maxRetries: 0 } : undefined));
        break;
      } catch (e) {
        if (speed === "fast" && fastUnavailable(e)) { speed = "standard"; continue; }
        throw e;
      }
    }
    const cost = costOf(ANALYSIS_MODEL, speed, msg.usage);
    console.log(`[visit-analysis] ${JSON.stringify({ sessionId, ms: Date.now() - t0, speed, stop: msg.stop_reason, input: msg.usage.input_tokens, output: msg.usage.output_tokens, cost: Number(cost.toFixed(4)), sizes: dossier.sizes })}`);
    if (unusable(msg)) {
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

