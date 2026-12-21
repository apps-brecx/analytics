"use client";
import { useMemo } from "react";
import { checkoutEnding, checkoutScreen, type CkInfo } from "@/lib/site/checkout-screen";

type Item = { t: number; label: string; ck?: CkInfo };
const money = (v: number | null) => (v == null ? "—" : v === 0 ? "Free" : `$${v.toFixed(2)}`);
const STATE = { todo: "Not started", now: "Filling in", done: "Done", error: "Needs fixing" } as const;

/**
 * Shopify's checkout, drawn from the checkout steps at one moment of the visit. Shown over the video's last
 * frame once the video ends (checkout can't be video-recorded), so the visit plays on to how it ended.
 */
export function CheckoutStage({ items, at }: { items: Item[]; at: number }) {
  const s = useMemo(() => checkoutScreen(items, at), [items, at]);
  return (
    <div className="rp-ck" onClick={(e) => e.stopPropagation()}>
      <div className="rp-ck-head">
        <CartIcon />
        <b>Shopify checkout</b>
        <span className="rp-ck-why">drawn from the checkout steps · Shopify doesn&apos;t allow video inside checkout</span>
      </div>
      {s.errors.length > 0 && (
        <div className="rp-ck-alert" role="status">
          <b>Checkout showed:</b>
          {s.errors.map((e, i) => <div key={i}>{e}</div>)}
        </div>
      )}
      <div className="rp-ck-body">
        <div className="rp-ck-secs">
          {s.sections.map((x) => (
            <div key={x.id} className={`rp-ck-sec ${x.state}`}>
              <div className="rp-ck-sec-top"><span className="rp-ck-dot" /><b>{x.name}</b><span className="rp-ck-state">{STATE[x.state]}</span></div>
              {x.lines.map((l, i) => <div key={i} className="rp-ck-line">{l}</div>)}
            </div>
          ))}
        </div>
        <div className="rp-ck-sum">
          <b>Order summary</b>
          {s.items != null && <div className="muted">{s.items} item{s.items === 1 ? "" : "s"}</div>}
          <div className="rp-ck-row"><span className="muted">Shipping</span><span>{s.ship == null ? "Not chosen yet" : money(s.ship)}</span></div>
          <div className="rp-ck-row rp-ck-total"><span>Total</span><span>{money(s.total)}</span></div>
          <div className="muted text-xs">{s.codes.length ? `Discount: ${s.codes.join(", ")}` : "No discount code"}</div>
          {s.bought != null && <div className="rp-ck-paid">Paid {money(s.bought)}</div>}
        </div>
      </div>
      {s.last && <div className="rp-ck-foot">Last move: <b>{s.last}</b></div>}
    </div>
  );
}

/** The card at the end of a visit that went to checkout: bought, or where and why they left. */
export function CheckoutEnd({ items, link, onReplay }: { items: Item[]; link: { href: string; label: string } | null; onReplay: () => void }) {
  const e = useMemo(() => checkoutEnding(items), [items]);
  if (!e) return null;
  return (
    <div className="rp-ck-end" onClick={(ev) => ev.stopPropagation()}>
      <div className="rp-ck-endcard">
        <span className={`rp-ck-tag ${e.tone}`}>{e.tag}</span>
        <div className="rp-ck-endtitle">{e.title}</div>
        {e.lines.map((l, i) => <div key={i} className="rp-ck-endline">{l}</div>)}
        <div className="mt-4 flex flex-wrap gap-2">
          {link && <a className="btn btn-sm btn-primary" href={link.href} target="_blank" rel="noreferrer">{link.label} ↗</a>}
          <button type="button" className="btn btn-sm" onClick={onReplay}>Watch again</button>
        </div>
      </div>
    </div>
  );
}

const CartIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 7h12l-1 13H7z" /><path d="M9 7a3 3 0 0 1 6 0" /></svg>
);
