import Link from "next/link";
import { BackLink } from "@/components/back/BackLink";
import { AddToList } from "@/components/lists/AddToList";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Chip, DeviceIcon, SiteTabs, CountryTag } from "@/components/site/Bits";
import { ReplayPlayer, type TimelineItem } from "@/components/site/ReplayPlayer";
import { getFilters, qs } from "@/lib/filters";
import { OUTCOME, clock, dur, elementLabel, outcomeOf, visitorName } from "@/lib/site/common";
import { noVideoWhy, sessionDetail } from "@/lib/site/queries";
import { BreakdownButton, VisitBreakdown, type BreakdownData } from "@/components/site/VisitBreakdown";
import { aiEnabled } from "@/lib/ai";
import { ownerState } from "@/lib/connect/owner";
import { getAnalysis } from "@/lib/site/analysis";
import { FLAG_BY_KEY, sessionMarks } from "@/lib/site/flags";
import { WhoCard } from "@/components/site/WhoCard";
import { customerHref } from "@/lib/search";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
type P = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

const CHECKOUT: Record<string, string> = {
  checkout_started: "Started checkout", checkout_contact_info_submitted: "Entered contact details", checkout_address_info_submitted: "Entered address",
  checkout_shipping_info_submitted: "Chose shipping", payment_info_submitted: "Entered payment",
};

function toItems(events: { ts: Date; type: string; path: string | null; props: unknown }[]): TimelineItem[] {
  const out: TimelineItem[] = [];
  const seenErr = new Set<string>();
  for (const e of events) {
    const p = (e.props ?? {}) as P, t = e.ts.getTime();
    switch (e.type) {
      case "page_view": out.push({ t, kind: "page", label: `Opened ${e.path ?? "a page"}`, sub: str(p.title) || undefined }); break;
      case "click": out.push({ t, kind: "click", label: `Clicked ${elementLabel(str(p.text), str(p.el))}`, sub: str(p.href) ? `→ ${str(p.href)}` : undefined }); break;
      case "rage_click": out.push({ t, kind: "rage", label: `Rage clicked ${elementLabel(str(p.text), str(p.el))}`, sub: p.resp === 0 ? "Clicked repeatedly and the page did not react" : "Clicked the same spot many times in a row" }); break;
      case "dead_click": out.push({ t, kind: "dead", label: `Clicked ${elementLabel(str(p.text), str(p.el))}`, sub: "Looks clickable, nothing happened" }); break;
      case "add_to_cart": out.push({ t, kind: "cart", label: "Added to cart" }); break;
      case "remove_from_cart": out.push({ t, kind: "cart", label: "Removed an item from the cart" }); break;
      case "search_submitted": out.push({ t, kind: "search", label: `Searched “${str(p.q)}”`, sub: typeof p.results === "number" ? `${p.results} results shown` : undefined }); break;
      case "discount_tried": out.push({ t, kind: "other", label: `Tried discount code ${str(p.code)}` }); break;
      case "checkout_completed": out.push({ t, kind: "buy", label: `Purchased${typeof p.value === "number" ? ` $${p.value.toFixed(2)}` : ""}` }); break;
      case "js_error": {
        if (str(p.src) === "checkout_alert") { out.push({ t, kind: "rage", label: `Checkout showed: ${str(p.msg)}` }); break; }
        const k = `${e.path}|${str(p.msg)}`;
        if (seenErr.has(k)) break;
        seenErr.add(k);
        out.push({ t, kind: "error", label: `Page error: ${str(p.msg).replace(/^Uncaught /, "")}`, sub: str(p.afterClick) ? `Right after clicking ${elementLabel("", str(p.afterClick))}` : undefined });
        break;
      }
      case "page_hidden": if (typeof p.engagedMs === "number" && p.engagedMs > 1000) out.push({ t, kind: "other", label: `Left the page or switched tabs`, sub: `${dur(p.engagedMs)} on the page${typeof p.maxY === "number" && typeof p.dh === "number" && p.dh > 0 ? ` · scrolled ${Math.round(Math.min(1, (p.maxY as number) / (p.dh as number)) * 100)}% down` : ""}` }); break;
      default: if (CHECKOUT[e.type]) out.push({ t, kind: "checkout", label: CHECKOUT[e.type] });
    }
  }
  return out;
}

export default async function SessionPage({ params, searchParams }: { params: { id: string }; searchParams: SP }) {
  const f = await getFilters(searchParams);
  const d = /^[A-Za-z0-9_-]{8,64}$/.test(params.id) ? await sessionDetail(params.id) : null;
  if (!d) notFound();
  const s = d.session, out = outcomeOf(s);
  const items = toItems(d.events);
  const [analysis, marks, owner, enabled] = await Promise.all([getAnalysis(s.id), sessionMarks([s.id]), ownerState(), aiEnabled()]);
  const reasons = (marks.get(s.id)?.flags ?? []).map((k) => ({ label: FLAG_BY_KEY[k].label, why: FLAG_BY_KEY[k].why }));
  const initial: BreakdownData | null = analysis ? { status: analysis.status, createdAt: new Date(analysis.createdAt).toISOString(), report: analysis.report, costUsd: analysis.costUsd, error: analysis.error, requestedBy: analysis.requestedBy, speed: analysis.speed } : null;
  const why = await noVideoWhy(s);
  return (
    <Shell path="/site/sessions" sp={searchParams}>
      <SiteTabs f={f} active="/site/sessions" device="all" showDevice={false} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <BackLink parent={["All recordings", `/site/sessions${qs(f, {})}`]} here={`Recording: ${d.who.customer ? d.who.customer.name || d.who.customer.email || visitorName(s.visitorId) : visitorName(s.visitorId)}`} />
        <h1 className="page">{d.who.customer ? <Link href={customerHref(d.who.customer.id)} className="hover:underline">{d.who.customer.name || d.who.customer.email || visitorName(s.visitorId)}</Link> : <Link href={`/site/visitors/${s.visitorId}${qs(f, {})}`} className="hover:underline">{visitorName(s.visitorId)}</Link>}</h1>
        <CountryTag c={s.country} />
        <span className="muted inline-flex items-center gap-1 text-sm"><DeviceIcon device={s.device} />{s.browser}{s.os ? ` · ${s.os}` : ""}</span>
        <span className="muted text-sm">{clock(new Date(s.startedAt))} · {dur(s.engagedMs)} active · {s.pageviews} pages</span>
        <span className="visit-actions ml-auto flex flex-wrap items-center gap-1.5">
          <Chip><ChannelLink channel={s.channel} className="hover:underline" />{s.campaign ? ` · ${s.campaign}` : ""}</Chip>
          {s.rageClicks > 0 && <Chip color="var(--st-critical)">{s.rageClicks} rage</Chip>}
          {s.deadClicks > 0 && <Chip color="var(--st-warn)">{s.deadClicks} dead</Chip>}
          <Chip color={OUTCOME[out].color}>{OUTCOME[out].label}{d.order ? ` · order ${d.order.name}` : ""}</Chip>
          <AddToList kind="session" id={s.id} small />
          <BreakdownButton ready={initial?.status === "done"} />
        </span>
      </div>
      <VisitBreakdown sessionId={s.id} sessionStart={new Date(s.startedAt).getTime()} initial={initial} reasons={reasons} recorded={s.recorded} canRun={owner.isOwner} enabled={enabled} />
      {/* the AI breakdown on top (as before), then the video sized to fit what is left of the window */}
      {/* the video comes first, sized to fit the window with its timeline bar visible */}
      <ReplayPlayer sessionId={s.id} items={items} sessionStart={new Date(s.startedAt).getTime()} why={why} />
      <p className="muted text-xs">Only card numbers and passwords are hidden. Checkout is Shopify&apos;s own page and can&apos;t be recorded, so a visit that goes to checkout pauses there and shows the checkout steps in the list only.</p>
      <WhoCard who={d.who} order={d.order} visitorId={s.visitorId} visitorHref={`/site/visitors/${s.visitorId}${qs(f, {})}`} />
    </Shell>
  );
}
