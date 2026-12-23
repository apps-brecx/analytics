import Link from "next/link";
import { customerHref, dateShort, orderHref, usd } from "@/lib/search";
import { visitorName } from "@/lib/site/common";
import type { WhoDetail } from "@/lib/site/queries";

type Order = { id: string; name: string; totalSales: unknown; processedAt: Date; customerOrderIndex: number; discountCodes: string[]; lines: { title: string; quantity: number }[] } | null;
const nth = (k: number) => `${k}${k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] ?? "th"}`;

/** Who this visit was and what they bought, with links to their customer and order pages. */
export function WhoCard({ who, order, visitorId, visitorHref }: { who: WhoDetail; order: Order; visitorId: string; visitorHref: string }) {
  const c = who.customer;
  return (
    <section className="card flex flex-wrap gap-x-8 gap-y-3 p-4 text-sm">
      <div className="min-w-[14rem] flex-1">
        <div className="muted mb-1 text-xs uppercase tracking-wide">Who</div>
        {c ? (
          <>
            <Link href={customerHref(c.id)} className="rec-link text-base font-semibold">{c.name || c.email || `Customer ${c.id}`}</Link>
            <div className="mt-1 space-y-0.5">
              {c.email && <div>{c.email}</div>}
              {c.phone && <div>{c.phone}</div>}
              <div className="muted">
                {c.ordersCount ? `${c.ordersCount} order${c.ordersCount === 1 ? "" : "s"} · ${usd(c.totalSpent)} spent` : "No orders yet"}
                {c.firstOrderAt ? ` · customer since ${dateShort(c.firstOrderAt)}` : ""}
                {[c.province, c.country].filter(Boolean).length ? ` · ${[c.province, c.country].filter(Boolean).join(", ")}` : ""}
              </div>
            </div>
          </>
        ) : who.knownEmail ? (
          <>
            <div className="text-base font-semibold">Known shopper, no order yet</div>
            <div className="muted mt-1">Our tracking has their email{who.knownSince ? ` since ${dateShort(who.knownSince)}` : ""} (typed on the site or from an email link). Their name shows here once they order.</div>
          </>
        ) : (
          <>
            <div className="text-base font-semibold">Not identified yet</div>
            <div className="muted mt-1">They have not ordered or typed an email on any visit we tracked.</div>
          </>
        )}
        <div className="muted mt-1 text-xs">
          Browser: <Link href={visitorHref} className="hover:underline">{visitorName(visitorId)}</Link>
          {who.browsers > 1 ? ` · ${who.match?.state === "likely" ? "likely the same" : "same"} person seen on ${who.browsers} browsers` : ""}
        </div>
        {who.match?.state === "likely" && <div className="muted mt-1 text-xs">Likely, not certain: recognized by internet connection and device after the browser lost our ID.</div>}
      </div>
      {order && (
        <div className="min-w-[14rem] flex-1">
          <div className="muted mb-1 text-xs uppercase tracking-wide">Bought on this visit</div>
          <Link href={orderHref(order.id)} className="rec-link text-base font-semibold">Order {order.name}</Link>
          <span className="ml-2">{usd(order.totalSales)}</span>
          <div className="muted mt-0.5">{order.customerOrderIndex === 1 ? "Their first order" : `Their ${nth(order.customerOrderIndex)} order`}{order.discountCodes.length ? ` · code ${order.discountCodes.join(", ")}` : ""}</div>
          {order.lines.length > 0 && <ul className="mt-1 space-y-0.5">{order.lines.map((l, i) => <li key={i} className="truncate">{l.quantity} × {l.title}</li>)}</ul>}
        </div>
      )}
    </section>
  );
}
