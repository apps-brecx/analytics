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

/** "About this visit": everything we know about the visit and the shopper, in four columns. */
export function VisitDetails({ s, facts, who, order, outcome, visitorHref }: {
  s: { id: string; visitorId: string; channel: string; device: string | null; browser: string | null; os: string | null; country: string | null; region: string | null; engagedMs: number; pageviews: number };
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
      <h2 className="mb-3 font-medium">About this visit</h2>
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2 xl:grid-cols-4">
        <Col title="Where they came from">
          <Row k="Source"><ChannelLink channel={s.channel} className="hover:underline" /></Row>
          {from.ad && <Row k="Ad">{from.ad.name}{from.ad.campaign && <div className="muted text-xs">Campaign: {from.ad.campaign}</div>}</Row>}
          {from.click && <Row k="Arrived by">{from.click}</Row>}
          <Row k="Referrer">
            {from.referrerHost ? <a href={from.referrer!} target="_blank" rel="noreferrer noopener" className="underline" title={from.referrer!}>{from.referrerHost}</a>
              : <span className="muted">None (typed the address, a bookmark, or an app that hides it)</span>}
          </Row>
          <Row k="First page">{from.landing ?? "/"}</Row>
          <Row k="Last page">{from.exit ?? from.landing ?? "/"}</Row>
          {from.utm.length > 0 && <Row k="Link tags">{from.utm.map(([k, v]) => <div key={k}><span className="muted">{k}:</span> {v}</div>)}</Row>}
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
          {who.browsers > 1 && <Row k="Devices">Same person on {who.browsers} browsers</Row>}
          <Row k="Marketing OK">{person.marketing == null ? <span className="muted">Not reported</span> : person.marketing ? "Yes" : "No"}</Row>
          {person.customer && person.customer.tags.length > 0 && <Row k="Tags">{person.customer.tags.join(", ")}</Row>}
        </Col>

        <Col title="This visit">
          <Row k="When">{clock(visit.start)}<div className="muted text-xs">{dur(total)} long · {dur(s.engagedMs)} active · {plural(s.pageviews, "page")}</div></Row>
          <Row k="Got as far as"><span style={{ color: OUTCOME[outcome].color }}>●</span> {OUTCOME[outcome].label}</Row>
          <Row k="Products seen">{visit.products.length ? visit.products.slice(0, 10).map((p) => <div key={p.handle} className="truncate" title={p.title}>{p.title}</div>) : <span className="muted">None</span>}
            {visit.products.length > 10 && <div className="muted text-xs">and {visit.products.length - 10} more</div>}</Row>
          {visit.collections.length > 0 && <Row k="Collections">{visit.collections.join(", ")}</Row>}
          {visit.searches.length > 0 && <Row k="Searched">{visit.searches.map((q) => `“${q}”`).join(", ")}</Row>}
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
          <Row k="Location">{country ?? "Unknown"}{s.region ? `, ${s.region}` : ""}</Row>
          <Row k="Browser id"><Link href={visitorHref} className="hover:underline">{visitorName(s.visitorId)}</Link><div className="muted text-xs">Every visit from this browser</div></Row>
        </Col>
      </div>
    </section>
  );
}
