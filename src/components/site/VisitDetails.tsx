import Link from "next/link";
import type { ReactNode } from "react";
import { ChannelLink } from "@/components/marketing/ChannelLink";
import { customerHref, dateShort, orderHref, usd } from "@/lib/search";
import { OUTCOME, clock, dur, visitorName, type Outcome } from "@/lib/site/common";
import type { WhoDetail } from "@/lib/site/queries";
import type { VisitFacts } from "@/lib/site/visit-facts";

type Order = { id: string; name: string; totalSales: unknown; customerOrderIndex: number; discountCodes: string[]; lines: { title: string; quantity: number }[] } | null;
const COUNTRY = new Intl.DisplayNames(["en"], { type: "region" });
const nth = (k: number) => `${k}${k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] ?? "th"}`;
const plural = (k: number, w: string) => `${k.toLocaleString()} ${w}${k === 1 ? "" : "s"}`;
const DEVICE: Record<string, string> = { mobile: "Phone", tablet: "Tablet", desktop: "Computer" };

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-x-2 py-1">
      <dt className="muted">{k}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
function Col({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <h3 className="muted mb-1 text-xs font-medium uppercase tracking-wide">{title}</h3>
      <dl className="divide-y divide-[var(--border)]">{children}</dl>
    </div>
  );
}

const MATCH: Record<string, string> = { EXACT: "exact match", PHRASE: "phrase match", BROAD: "broad match" };
const DEV_WORD: Record<string, string> = { mobile: "phone", tablet: "tablet", desktop: "computer" };

/** What they searched on Google: exact when only one search fits this visit, else the likely ones, and why. */
export function GoogleSearch({ facts, device, startedAt }: { facts: VisitFacts; device: string | null; startedAt: Date }) {
  const { google, search: v } = facts.from;
  if (!google) return null;
  const ageH = (Date.now() - new Date(startedAt).getTime()) / 3_600_000;
  const dev = DEV_WORD[device ?? ""] ?? "device";
  const terms = v?.terms ?? [];
  let body: ReactNode;
  if (v && terms.length && v.exact) {
    body = <><span className="font-semibold">“{terms[0].q}”</span>
      <div className="muted text-xs">{v.how === "analytics" ? "From Google Analytics, which ties the search to this ad click." : v.how === "ads" ? "The only search that got a click on this ad that day, so it is theirs." : `The only Google search that brought anyone to this page that day on a ${dev}, so it is theirs.`}</div></>;
  } else if (v && terms.length) {
    body = <>{terms.slice(0, 3).map((t) => <div key={t.q}><span className="font-medium">“{t.q}”</span> <span className="muted text-xs">{t.clicks.toLocaleString()} {v.how === "analytics" ? "visit" : "click"}{t.clicks === 1 ? "" : "s"}</span></div>)}
      {terms.length > 3 && <div className="muted text-xs">and {terms.length - 3} more</div>}
      <div className="muted text-xs">{v.how === "analytics" ? "Google Analytics has more than one ad visit like this in the same minute." : v.how === "ads" ? "Likely: the searches that got clicks on this ad that day. Google doesn't say which was theirs." : `Likely: the searches that brought people to this page from Google that day on a ${dev}. Google doesn't say which was theirs.`}{v.hidden > 0 ? ` Plus ${v.hidden.toLocaleString()} click${v.hidden === 1 ? "" : "s"} on searches Google keeps private.` : ""}</div></>;
  } else if (google === "ad") {
    body = <span className="muted">{ageH < 30 ? "Not in yet. Google reports ad searches a few hours after the click." : "Google keeps this search private (it doesn't name rare searches)."}</span>;
  } else {
    body = <span className="muted">{ageH < 30 ? "Not in yet. Search Console shares searches a few hours later." : "Google keeps this search private (it doesn't name rare searches)."}</span>;
  }
  return (
    <>
      <Row k="Google search">{body}</Row>
      {v?.keyword && <Row k="Ad keyword">“{v.keyword}”{v.matchType && MATCH[v.matchType] ? <span className="muted text-xs"> · {MATCH[v.matchType]}</span> : null}</Row>}
    </>
  );
}

/** "About this visit": everything we know about the visit and the shopper, in four columns. */
export function VisitDetails({ s, facts, who, order, outcome, visitorHref }: {
  s: { id: string; visitorId: string; channel: string; device: string | null; campaignName?: string | null; campaignKey?: string | null; adGroupName?: string | null; adGroupKey?: string | null; browser: string | null; os: string | null; country: string | null; region: string | null; city?: string | null; network?: string | null; engagedMs: number; pageviews: number };
  facts: VisitFacts; who: WhoDetail; order: Order; outcome: Outcome; visitorHref: string;
}) {
  const { from, person, visit } = facts;
  const c = who.customer;
  const total = visit.end.getTime() - visit.start.getTime();
  // all their orders to date (the customer record can lag behind the orders we have)
  const allOrders = Math.max(person.customer?.orders ?? 0, person.ordersBefore + (order ? 1 : 0));
  const allSpent = Math.max(person.customer?.spent ?? 0, person.spentBefore + (order ? Number(order.totalSales ?? 0) : 0));
  const country = s.country && /^[A-Z]{2}$/.test(s.country) ? (() => { try { return COUNTRY.of(s.country!) ?? s.country; } catch { return s.country; } })() : null;
  return (
    <section className="card p-4 text-sm" aria-label="About this visit">
      <h2 className="section">About this visit</h2>
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2 xl:grid-cols-4">
        <Col title="Where they came from">
          <Row k="Source"><ChannelLink channel={s.channel} className="hover:underline" /></Row>
          {s.campaignName && s.campaignKey && <Row k="Campaign"><Link href={`/ads/${encodeURIComponent(s.campaignKey)}`} className="rec-link font-semibold">{s.campaignName}</Link></Row>}
          {s.adGroupName && s.adGroupKey && <Row k={s.channel === "google_paid" ? "Ad group" : "Ad set"}><Link href={`/ads/${encodeURIComponent(s.adGroupKey)}`} className="rec-link">{s.adGroupName}</Link></Row>}
          <GoogleSearch facts={facts} device={s.device} startedAt={visit.start} />
          {from.ad && <Row k="Ad">{from.ad.name}{from.ad.campaign && <div className="muted text-xs">Campaign: {from.ad.campaign}</div>}</Row>}
          {from.click && <Row k="Arrived by">{from.click}</Row>}
          <Row k="Referrer">
            {from.referrerHost ? <a href={from.referrer!} target="_blank" rel="noreferrer noopener" className="link" title={from.referrer!}>{from.referrerHost}</a>
              : <span className="muted">None (typed the address, a bookmark, or an app that hides it)</span>}
          </Row>
          <Row k="First page">{from.landing ?? "/"}</Row>
          <Row k="Last page">{from.exit ?? from.landing ?? "/"}</Row>
          {from.utm.length > 0 && <Row k="Link tags">{from.utm.map(([k, v]) => {
            // Google's Shopping links carry ids: say whose they are
            const name = k === "Campaign" && s.campaignName && s.campaignKey?.endsWith(`:${v}`) ? s.campaignName : k === "Content" && s.adGroupName && s.adGroupKey?.endsWith(`:${v}`) ? s.adGroupName : null;
            return <div key={k}><span className="muted">{k}:</span> {name ? <>{name} <span className="muted text-xs">(id {v})</span></> : v}</div>;
          })}</Row>}
        </Col>

        <Col title="The shopper">
          <Row k="Who">
            {c ? <Link href={customerHref(c.id)} className="rec-link font-semibold">{c.name || c.email || `Customer ${c.id}`}</Link>
              : who.knownEmail ? <>Known email, not a customer yet</> : <span className="muted">Not identified yet</span>}
            {c?.email && <div className="text-xs">{c.email}</div>}
            {c?.phone && <div className="text-xs">{c.phone}</div>}
          </Row>
          <Row k="Customer">
            {allOrders > 0
              ? <>Yes, {plural(allOrders, "order")} · {usd(allSpent)} in all{person.customer?.since && <div className="muted text-xs">Customer since {dateShort(person.customer.since)}{person.customer.firstChannel ? `, first came from ${person.customer.firstChannel}` : ""}</div>}</>
              : "No, never ordered"}
          </Row>
          <Row k="Before this visit">
            {person.ordersBefore ? <>{plural(person.ordersBefore, "order")}, {usd(person.spentBefore)}{person.lastOrderBefore && <span className="muted"> · last {dateShort(person.lastOrderBefore)}</span>}</> : "No orders"}
          </Row>
          <Row k="Visits">
            {person.visitNumber === 1 ? "First visit" : `${nth(person.visitNumber)} visit`}{person.visits > 1 ? ` of ${person.visits}` : ""}
            {person.firstSeen && person.visitNumber > 1 && <div className="muted text-xs">First seen {dateShort(person.firstSeen)}{person.firstChannel ? ` from ${person.firstChannel}` : ""}</div>}
            {person.lastVisit && <div className="muted text-xs">Visit before: {clock(new Date(person.lastVisit.at))} from {person.lastVisit.channel}</div>}
          </Row>
          {who.browsers > 1 && <Row k="Devices">{who.match?.state === "likely" ? "Likely the same" : "Same"} person on {who.browsers} browsers</Row>}
          {who.match && <Row k="Recognized by">{who.match.of.startsWith("customer:") ? "Shopify email click" : "Connection and device"}{who.match.state === "confirmed" ? ", then confirmed by the same email" : " (likely, not certain)"}
            {who.match.why.map((w) => <div key={w} className="muted text-xs">{w}</div>)}</Row>}
          <Row k="Marketing OK">{person.marketing == null ? <span className="muted">Not reported</span> : person.marketing ? "Yes" : "No"}</Row>
          {person.customer && person.customer.tags.length > 0 && <Row k="Tags">{person.customer.tags.join(", ")}</Row>}
        </Col>

        <Col title="This visit">
          <Row k="When">{clock(visit.start)}<div className="muted text-xs">{dur(total)} long · {dur(s.engagedMs)} active · {plural(s.pageviews, "page")}</div></Row>
          <Row k="Got as far as"><span style={{ color: OUTCOME[outcome].color }}>●</span> {OUTCOME[outcome].label}</Row>
          <Row k="Products seen">{visit.products.length ? visit.products.slice(0, 10).map((p) => <div key={p.handle} className="truncate" title={p.title}>{p.title}</div>) : <span className="muted">None</span>}
            {visit.products.length > 10 && <div className="muted text-xs">and {visit.products.length - 10} more</div>}</Row>
          {visit.collections.length > 0 && <Row k="Collections">{visit.collections.join(", ")}</Row>}
          {visit.searches.length > 0 && <Row k="Searched the store">{visit.searches.map((q) => `“${q}”`).join(", ")}</Row>}
          <Row k="Cart">{visit.adds ? `Added ${plural(visit.adds, "time")}` : "Nothing added"}{visit.removes ? ` · removed ${plural(visit.removes, "time")}` : ""}</Row>
          {visit.codes.length > 0 && <Row k="Discount codes">{visit.codes.join(", ")}</Row>}
          {visit.checkout && <Row k="Checkout">{visit.checkout.value != null ? usd(visit.checkout.value) : "Reached"}{visit.checkout.items != null ? ` · ${plural(visit.checkout.items, "item")}` : ""}</Row>}
          {order && <Row k="Bought"><Link href={orderHref(order.id)} className="rec-link font-semibold">Order {order.name}</Link> {usd(order.totalSales)}
            <div className="muted text-xs">{order.customerOrderIndex === 1 ? "Their first order" : `Their ${nth(order.customerOrderIndex)} order`}{order.discountCodes.length ? ` · code ${order.discountCodes.join(", ")}` : ""}</div>
            {order.lines.map((l, i) => <div key={i} className="truncate text-xs">{l.quantity} × {l.title}</div>)}</Row>}
        </Col>

        <Col title="Device and place">
          <Row k="Device">{DEVICE[s.device ?? ""] ?? s.device ?? "Unknown"}</Row>
          <Row k="Browser">{s.browser ?? "Unknown"}</Row>
          <Row k="System">{s.os ?? "Unknown"}</Row>
          <Row k="Location">{[s.city, s.region, country].filter(Boolean).join(", ") || "Unknown"}{s.network && <div className="muted text-xs">{s.network}</div>}</Row>
          <Row k="Browser id"><Link href={visitorHref} className="hover:underline">{visitorName(s.visitorId)}</Link><div className="muted text-xs">Every visit from this browser</div></Row>
        </Col>
      </div>
    </section>
  );
}
