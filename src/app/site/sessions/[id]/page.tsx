import { PageHead } from "@/components/ui/PageHead";
import Link from "next/link";
import { BackLink } from "@/components/back/BackLink";
import { AddToList } from "@/components/lists/AddToList";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Chip, DeviceIcon, CountryTag } from "@/components/site/Bits";
import { BotBadge } from "@/components/site/BotBadge";
import { MAYBE_AT } from "@/lib/bot-levels";
import { ReplayPlayer, type TimelineItem } from "@/components/site/ReplayPlayer";
import { getFilters, qs } from "@/lib/filters";
import { OUTCOME, clock, dur, elementLabel, outcomeLabel, outcomeOf, visitorName } from "@/lib/site/common";
import { noVideoWhy, sessionDetail } from "@/lib/site/queries";
import { BreakdownButton, VisitBreakdown, type BreakdownData } from "@/components/site/VisitBreakdown";
import { aiEnabled } from "@/lib/ai";
import { ownerState } from "@/lib/connect/owner";
import { getAnalysis } from "@/lib/site/analysis";
import { FLAG_BY_KEY, sessionMarks } from "@/lib/site/flags";
import { VisitDetails } from "@/components/site/VisitDetails";
import { visitFacts } from "@/lib/site/visit-facts";
import { searchShort } from "@/lib/site/search-match";
import { VisitNotes } from "@/components/site/VisitNotes";
import { prisma } from "@/lib/db";
import { customerHref } from "@/lib/search";
import { checkoutForVisit, shopifyAdminUrl } from "@/lib/shopify-checkouts";
import { sceneOf } from "@/lib/site/scenario";
import { USED_UP, ckInfo, filledIn, typedCode, type TypedCode } from "@/lib/site/checkout-screen";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
type P = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

const CHECKOUT: Record<string, string> = {
  checkout_started: "Started checkout", checkout_contact_info_submitted: "Entered contact details", checkout_address_info_submitted: "Entered address",
  checkout_shipping_info_submitted: "Chose shipping", payment_info_submitted: "Entered payment",
};

type Ck = Awaited<ReturnType<typeof checkoutForVisit>>;
const isCheckout = (type: string, p: P) => Boolean(CHECKOUT[type]) || type.startsWith("ck_") || (type === "js_error" && str(p.src) === "checkout_alert");

// Shopify checkout field names, in words.
const FIELDS: [RegExp, string][] = [
  [/reduction|discount|gift.?card|coupon/i, "discount code"], [/email/i, "email"], [/phone/i, "phone"], [/first.?name/i, "first name"], [/last.?name/i, "last name"],
  [/address1|street/i, "address"], [/address2|apartment/i, "apartment"], [/city/i, "city"], [/zone|province|state/i, "state"], [/zip|postal/i, "ZIP code"],
  [/country/i, "country"], [/company/i, "company"], [/shipping.?(rate|method|line)|delivery/i, "shipping option"], [/marketing|newsletter|accepts/i, "email offers box"],
  [/save.?(info|my)|remember/i, "save my info box"], [/billing/i, "billing address"], [/tip/i, "tip"],
];
function fieldName(p: P): string {
  const k = `${str(p.id)} ${str(p.name)}`;
  for (const [re, name] of FIELDS) if (re.test(k)) return name;
  return k.trim() || "a field";
}
function checkoutItem(type: string, p: P, path: string | null): Omit<TimelineItem, "t"> | null {
  switch (type) {
    case "ck_page": return { kind: "checkout", label: "Checkout page loaded", sub: path ?? undefined };
    case "ck_click": {
      const what = str(p.value) || str(p.name) || str(p.id) || (str(p.href) ? "a link" : str(p.tag) || "something");
      return { kind: "click", label: `Checkout: clicked ${what.slice(0, 60)}`, sub: str(p.href) ? `→ ${str(p.href)}` : undefined };
    }
    case "ck_field": {
      if (str(p.act) !== "change") return null;
      const f = fieldName(p);
      if (p.hidden) return { kind: "checkout", label: "Checkout: filled in a card or password field", sub: "Value never recorded" };
      return { kind: "checkout", label: `Checkout: ${str(p.value) ? `entered ${f}` : `cleared ${f}`}`, sub: str(p.value) || undefined };
    }
    case "ck_submit": return { kind: "checkout", label: "Checkout: sent a form", sub: Array.isArray(p.fields) ? (p.fields as P[]).map(fieldName).filter((x, i, a) => a.indexOf(x) === i).slice(0, 6).join(", ") : undefined };
    case "ck_error": return { kind: "rage", label: `Checkout app error${str(p.ext) ? ` (${str(p.ext)})` : ""}`, sub: str(p.msg) || undefined };
  }
  return null;
}

/** One use of the discount code box: the code, and what Shopify did with it. */
function codeItem(c: TypedCode): Omit<TimelineItem, "t"> {
  const usedUp = !c.code && USED_UP.test(c.msg);
  const label = c.code ? `Checkout: entered discount code ${c.code}` : usedUp ? "Checkout: entered a discount code that was already used up" : "Checkout: typed in the discount code box";
  const sub = c.result === "accepted" ? "Accepted" : usedUp ? `Refused: ${c.msg}. Shopify only shows us which code it was if they go back to the store.` : c.result === "refused" ? `Refused: ${c.msg}`
    : c.code ? undefined : "Shopify hides what was typed until it accepts or refuses the code";
  return { kind: "checkout", label, sub: c.hidden ? `${sub ?? ""}${sub ? " · " : ""}Looked like a gift card or card number, so it was not kept` : sub };
}

function toItems(events: { ts: Date; type: string; path: string | null; url?: string | null; props: unknown }[], ck: Ck = null): TimelineItem[] {
  const out: TimelineItem[] = [];
  const seenErr = new Set<string>();
  // Checkout is Shopify's page: we only hear its steps. A store page right after them means they left checkout.
  let ckFrom: number | null = null, ckNoted = false;
  const firstCk = events.find((e) => isCheckout(e.type, (e.props ?? {}) as P));
  for (const [i, e] of events.entries()) {
    const p = (e.props ?? {}) as P, t = e.ts.getTime();
    if (isCheckout(e.type, p)) ckFrom ??= t;
    if (e.type === "checkout_completed") ckFrom = null;
    if (e.type === "page_view" && ckFrom != null) {
      out.push({ t: t - 1, kind: "checkout", label: "Left checkout, back on the store", sub: `${dur(t - ckFrom)} at checkout without buying`, ck: { left: true } });
      ckFrom = null;
    }
    const before = out.length;
    switch (e.type) {
      case "ck_field": {
        const code = typedCode(events, i);
        if (code) { out.push({ t, ...codeItem(code) }); break; }
        const fills = filledIn(events, i);
        if (fills.length) { out.push({ t, kind: "checkout", label: "Checkout: details filled in without typing (autofill or a saved address)", sub: fills.map((x) => x.val).join(" · "), ck: { fills } }); break; }
        const it = checkoutItem(e.type, p, e.path); if (it) out.push({ t, ...it }); break;
      }
      case "ck_page": case "ck_click": case "ck_submit": case "ck_error": { const it = checkoutItem(e.type, p, e.path); if (it) out.push({ t, ...it }); break; }
      case "identify": if (str(p.form) === "login") out.push({ t, kind: "other", label: "Logged in to their account" }); break;
      case "page_view": out.push({ t, kind: "page", label: `Opened ${e.path ?? "a page"}`, sub: str(p.title) || undefined, url: e.url || e.path || undefined }); break;
      case "click": out.push({ t, kind: "click", label: `Clicked ${elementLabel(str(p.text), str(p.el))}`, sub: str(p.href) ? `→ ${str(p.href)}` : undefined, url: str(p.href) || undefined }); break;
      case "rage_click": out.push({ t, kind: "rage", label: `Rage clicked ${elementLabel(str(p.text), str(p.el))}`, sub: p.resp === 0 ? "Clicked repeatedly and the page did not react" : "Clicked the same spot many times in a row" }); break;
      case "dead_click": out.push({ t, kind: "dead", label: `Clicked ${elementLabel(str(p.text), str(p.el))}`, sub: "Looks clickable, nothing happened" }); break;
      case "add_to_cart": out.push({ t, kind: "cart", label: "Added to cart" }); break;
      case "remove_from_cart": out.push({ t, kind: "cart", label: "Removed an item from the cart" }); break;
      case "search_submitted": out.push({ t, kind: "search", label: `Searched “${str(p.q)}”`, sub: typeof p.results === "number" ? `${p.results} results shown` : undefined }); break;
      case "discount_tried": out.push({ t, kind: "other", label: `Tried discount code ${str(p.code)}` }); break;
      case "checkout_completed": out.push({ t, kind: "buy", label: `Purchased${typeof p.value === "number" ? ` $${p.value.toFixed(2)}` : ""}` }); break;
      case "js_error": {
        if (str(p.src) === "checkout_alert") { out.push({ t, kind: "rage", label: `Checkout showed: ${str(p.msg)}`, sub: str(p.code) && !str(p.msg).includes(str(p.code)) ? `Code entered: ${str(p.code)}` : undefined }); break; }
        const k = `${e.path}|${str(p.msg)}`;
        if (seenErr.has(k)) break;
        seenErr.add(k);
        out.push({ t, kind: "error", label: `Page error: ${str(p.msg).replace(/^Uncaught /, "")}`, sub: str(p.afterClick) ? `Right after clicking ${elementLabel("", str(p.afterClick))}` : undefined });
        break;
      }
      case "page_hidden": if (typeof p.engagedMs === "number" && p.engagedMs > 1000) out.push({ t, kind: "other", label: `Left the page or switched tabs`, sub: `${dur(p.engagedMs)} on the page${typeof p.maxY === "number" && typeof p.dh === "number" && p.dh > 0 ? ` · scrolled ${Math.round(Math.min(1, (p.maxY as number) / (p.dh as number)) * 100)}% down` : ""}` }); break;
      default: if (CHECKOUT[e.type]) {
        const codes = Array.isArray(p.codes) ? (p.codes as string[]).join(", ") : "";
        out.push({ t, kind: "checkout", label: CHECKOUT[e.type], sub: [typeof p.value === "number" ? `$${p.value.toFixed(2)}` : "", codes ? `discount ${codes}` : "", typeof p.off === "number" ? `$${p.off.toFixed(2)} off` : ""].filter(Boolean).join(" · ") || undefined });
      }
    }
    // what this step changes on the checkout screen the player draws after the video ends
    const c = ckInfo(e.type, p);
    if (c && out.length > before) out[out.length - 1].ck = c;
    // What Shopify's own checkout record says, next to the first checkout step.
    if (ck && !ckNoted && e === firstCk) { ckNoted = true; out.push(ckItem(t + 1, ck)); }
  }
  if (ck && !ckNoted) out.push(ckItem(ck.createdAt.getTime(), ck));
  return out.sort((a, b) => a.t - b.t);
}
function ckItem(t: number, ck: NonNullable<Ck>): TimelineItem {
  return { t, kind: "checkout", label: ck.codes.length ? `Discount code at checkout: ${ck.codes.join(", ")}` : "No discount code at checkout",
    sub: `Shopify's checkout${ck.total != null ? ` · $${ck.total.toFixed(2)}` : ""}${ck.completedAt ? " · bought later" : ""}` };
}

export default async function SessionPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const f = await getFilters(searchParams);
  const d = /^[A-Za-z0-9_-]{8,64}$/.test(params.id) ? await sessionDetail(params.id) : null;
  if (!d) notFound();
  const s = d.session, out = outcomeOf(s);
  const ck = await checkoutForVisit(s.id, d.events);
  const notes = await prisma.sessionNote.findMany({ where: { sessionId: s.id }, orderBy: { createdAt: "asc" }, take: 200 });
  const items = [...toItems(d.events, ck), ...notes.filter((n) => n.at).map((n) => ({ t: n.at!.getTime(), kind: "note" as const, label: `Note: ${n.text.slice(0, 80)}`, sub: n.author ?? undefined }))].sort((a, b) => a.t - b.t);
  const shopifyCustomer = d.who.customer?.id ?? ck?.customerId ?? null;
  const raw = s as unknown as Parameters<typeof visitFacts>[0]; // sessionDetail reads every column
  const [analysis, marks, owner, enabled, facts] = await Promise.all([getAnalysis(s.id), sessionMarks([s.id]), ownerState(), aiEnabled(), visitFacts(raw, d.events, d.who.customer?.id ?? null)]);
  const reasons = (marks.get(s.id)?.flags ?? []).map((k) => ({ label: FLAG_BY_KEY[k].label, why: FLAG_BY_KEY[k].why }));
  const initial: BreakdownData | null = analysis ? { status: analysis.status, createdAt: new Date(analysis.createdAt).toISOString(), report: analysis.report, costUsd: analysis.costUsd, error: analysis.error, requestedBy: analysis.requestedBy, speed: analysis.speed } : null;
  const why = await noVideoWhy(s);
  const searched = searchShort(facts.from.search);
  return (
    <Shell path="/site/sessions" sp={searchParams}>
      <PageHead back={<BackLink here={`Recording: ${d.who.customer ? d.who.customer.name || d.who.customer.email || visitorName(s.visitorId) : visitorName(s.visitorId)}`} />} title={d.who.customer ? <Link href={customerHref(d.who.customer.id)} className="hover:underline">{d.who.customer.name || d.who.customer.email || visitorName(s.visitorId)}</Link> : <Link href={`/site/visitors/${s.visitorId}${qs(f, {})}`} className="hover:underline">{visitorName(s.visitorId)}</Link>} tags={<CountryTag c={s.country} />} sub={<><DeviceIcon device={s.device} />{s.browser}{s.os ? ` · ${s.os}` : ""} · {clock(new Date(s.startedAt))} · {dur(s.engagedMs)} active · {s.pageviews} pages</>} actions={<>
          <AddToList kind="session" id={s.id} />
          <BreakdownButton ready={initial?.status === "done"} />
      </>} />
      <div className="-mt-1 flex flex-wrap items-center gap-1.5">
          <Chip><ChannelLink channel={s.channel} className="hover:underline" />{s.campaignName && s.campaignKey ? <> · <Link href={`/ads/${encodeURIComponent(s.campaignKey)}`} className="hover:underline">{s.campaignName}</Link></> : s.campaign && !searched ? ` · ${s.campaign}` : ""}</Chip>
          {searched && <Chip>{searched}</Chip>}
          {s.rageClicks > 0 && <Chip color="var(--st-critical)">{s.rageClicks} rage</Chip>}
          {s.deadClicks > 0 && <Chip color="var(--st-warn)">{s.deadClicks} dead</Chip>}
          <Chip color={OUTCOME[out].color}>{outcomeLabel(s)}{d.order ? ` · order ${d.order.name}` : ""}</Chip>
      </div>
      {((s as { botScore?: number | null }).botScore ?? 0) >= MAYBE_AT && (
        <p className="-mt-1 flex flex-wrap items-center gap-x-3 text-xs"><BotBadge score={(s as { botScore?: number | null }).botScore} why={(s as { botWhy?: string[] }).botWhy} full /></p>
      )}
      <p className="muted -mt-1 flex flex-wrap items-center gap-x-3 text-xs">
        {d.order || ck || shopifyCustomer ? <>
          <span>Open in Shopify:</span>
          {d.order && <a className="link" href={shopifyAdminUrl("orders", d.order.id)} target="_blank" rel="noreferrer">Order {d.order.name} ↗</a>}
          {ck && !d.order && <a className="link" href={shopifyAdminUrl("checkouts", ck.id)} target="_blank" rel="noreferrer">Abandoned checkout{ck.total != null ? ` $${ck.total.toFixed(2)}` : ""} ↗</a>}
          {shopifyCustomer && <a className="link" href={shopifyAdminUrl("customers", shopifyCustomer)} target="_blank" rel="noreferrer">Customer ↗</a>}
        </> : <span>Not in Shopify: no order, no checkout with contact details, and not a known customer.</span>}
      </p>
      <VisitBreakdown sessionId={s.id} sessionStart={new Date(s.startedAt).getTime()} initial={initial} reasons={reasons} recorded={s.recorded} canRun={owner.isOwner} enabled={enabled} />
      {/* the AI breakdown on top (as before), then the video sized to fit what is left of the window */}
      {/* the video comes first, sized to fit the window with its timeline bar visible */}
      <ReplayPlayer sessionId={s.id} items={items} scene={sceneOf(d.events)} sessionStart={new Date(s.startedAt).getTime()} why={why}
        ckLink={d.order ? { href: shopifyAdminUrl("orders", d.order.id), label: `Open order ${d.order.name} in Shopify` } : ck ? { href: shopifyAdminUrl("checkouts", ck.id), label: "Open this checkout in Shopify" } : null} />
      <p className="muted text-xs">Only card numbers and passwords are hidden. Shopify doesn&apos;t allow video inside its checkout on our plan, so when a visit goes to checkout the player carries on with a checkout screen drawn from every step, field and message we capture there.</p>
      <VisitDetails s={{ ...s, region: raw.region }} facts={facts} who={d.who} order={d.order} outcome={out} visitorHref={`/site/visitors/${s.visitorId}${qs(f, {})}`} />
      <VisitNotes sessionId={s.id} initial={notes.map((n) => ({ id: n.id, text: n.text, at: n.at ? n.at.toISOString() : null, author: n.author, createdAt: n.createdAt.toISOString() }))} sessionStart={new Date(s.startedAt).getTime()} />
    </Shell>
  );
}
