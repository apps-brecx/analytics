// Event names our pixel sends, and the funnel step each one proves.
export const FUNNEL: { step: number; key: string; label: string }[] = [
  { step: 1, key: "session_start", label: "Visited" },
  { step: 2, key: "engaged", label: "Engaged (10s+ or interacted)" },
  { step: 3, key: "product_viewed", label: "Viewed a product" },
  { step: 4, key: "add_to_cart", label: "Added to cart" },
  { step: 5, key: "cart_viewed", label: "Viewed cart" },
  { step: 6, key: "checkout_started", label: "Started checkout" },
  { step: 7, key: "checkout_contact_info_submitted", label: "Entered contact info" },
  { step: 8, key: "checkout_shipping_info_submitted", label: "Chose shipping" },
  { step: 9, key: "payment_info_submitted", label: "Entered payment" },
  { step: 10, key: "checkout_completed", label: "Purchased" },
];
export const STEP_OF: Record<string, number> = Object.fromEntries(FUNNEL.map((f) => [f.key, f.step]));
STEP_OF.page_view = 1;
STEP_OF.checkout_address_info_submitted = 7;

export const EVENT_TYPES = new Set([
  ...FUNNEL.map((f) => f.key), "page_view", "collection_viewed", "search_submitted", "remove_from_cart", "discount_tried",
  "checkout_address_info_submitted", "scroll", "rage_click", "dead_click", "js_error", "web_vitals", "identify", "click", "form_abandon", "page_hidden",
  "campaign_click", // a new ad/email click in the middle of a visit (the visit carries on)
  // Every move inside Shopify's checkout (checkout pixel): page loads, clicks, fields, form sends, app errors.
  "ck_page", "ck_click", "ck_field", "ck_submit", "ck_error",
  "moved", // first real mouse move, touch, wheel or key of a page view (people do this, most bots never do; lib/bot-score.ts)
  "cart", // what is in the cart after it changed: variants, quantities, codes ("Replay" rebuilds it, lib/site/scenario.ts)
  "internal", // the page knows it is the team's own visit (p.why: browser, editor, preview, admin, ip, replay)
]);

export type IncomingEvent = {
  t: string;                    // type
  ts?: number;                  // client ms
  url?: string;
  ref?: string | null;
  p?: Record<string, unknown>;  // props
};

export type IncomingBatch = {
  v: string;                    // visitor id
  s: string;                    // session id
  ua?: string;
  sw?: number;                  // screen width
  tz?: string;
  lang?: string;
  ck?: string;                  // Shopify's browser id (clientId), sent by the Shopify pixel
  mk?: boolean;                 // Shopify's marketing consent for this browser
  q?: boolean;                  // sent late: these events waited in the browser after a failed try
  nc?: number;                  // 1 = don't set the ID cookie (sent straight to t.syruvia.com from the store's own site)
  e: IncomingEvent[];
};
