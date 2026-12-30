// Syruvia Analytics: Shopify custom pixel (Settings > Customer events > Add custom pixel).
// Captures the checkout steps the storefront script cannot see, and the purchase.
// Paste this whole file as the pixel code. Permission: "Not required" for analytics data we own,
// or "Analytics" if you want it to respect cookie consent.
// Our server at two addresses: the second is used when the first is blocked or down.
const ENDPOINTS = ["https://t.syruvia.com/sv/e", "https://syruvia-analytics-va4s.onrender.com/sv/e"];
async function post(body) {
  for (const url of ENDPOINTS) {
    try { const r = await fetch(url, { method: "POST", body, headers: { "content-type": "text/plain" }, keepalive: true }); if (r.ok) return true; } catch (e) {}
  }
  return false;
}

// Shopify's own id for this browser (event.clientId). It lets the server find a shopper again
// after our cookie was cleared or Safari expired it.
const cleanCk = (c) => (c ? String(c).replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 100) : "");

async function ids(checkout, ck) {
  const attrs = (checkout && checkout.attributes) || [];
  const attr = (k) => (attrs.find((a) => a.key === k) || {}).value;
  // Our own visitor id: from the cart (set by our storefront script), else any copy it left behind.
  let vid = attr("_sa_vid") || (await browser.cookie.get("_sa_vid")) || (await browser.cookie.get("_sa_vb"));
  if (!vid) { try { vid = await browser.localStorage.getItem("_sa_vid"); } catch (e) {} }
  let sid = attr("_sa_sid");
  if (!sid) {
    try { const s = JSON.parse((await browser.localStorage.getItem("_sa_s")) || "null"); sid = s && s.id; } catch (e) {}
  }
  if (!vid) { vid = "ck" + (ck ? ck.replace(/[^A-Za-z0-9]/g, "").slice(0, 40) : checkout && checkout.token ? checkout.token.replace(/[^A-Za-z0-9]/g, "").slice(0, 30) : Date.now().toString(36)); }
  if (!sid) sid = vid.slice(0, 20) + "c";
  return { vid, sid };
}

// The checkout last seen on this page: DOM events (clicks, typing) carry no checkout of their own.
let lastCheckout = null;
async function send(type, event, props, at) {
  const checkout = (event.data && event.data.checkout) || lastCheckout;
  if (event.data && event.data.checkout) lastCheckout = event.data.checkout;
  const ck = cleanCk(event.clientId);
  const { vid, sid } = await ids(checkout, ck);
  const body = JSON.stringify({
    v: vid, s: sid, ck: ck || undefined,
    e: [{ t: type, ts: at || Date.now(), url: (event.context && event.context.document && event.context.document.location && event.context.document.location.href) || "", p: props }],
  });
  await post(body);
}

const money = (m) => (m && m.amount != null ? Number(m.amount) : null);
const base = (c) => ({
  value: money(c && c.totalPrice), subtotal: money(c && c.subtotalPrice), shipping: money(c && c.shippingLine && c.shippingLine.price),
  items: c && c.lineItems ? c.lineItems.reduce((a, l) => a + l.quantity, 0) : null, token: c && c.token,
  codes: c && c.discountApplications ? c.discountApplications.map((d) => d.title).filter(Boolean).slice(0, 5) : undefined,
  off: money(c && c.discountsAmount) || undefined,
});

// On store pages: tell the server which Shopify browser id goes with our visitor id, whenever the pair changes.
analytics.subscribe("page_viewed", async (e) => {
  const ck = cleanCk(e.clientId);
  if (!ck) return;
  const vid = (await browser.cookie.get("_sa_vid")) || "ck" + ck.replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
  const pair = vid + "|" + ck;
  try { if ((await browser.sessionStorage.getItem("_sa_ck")) === pair) return; } catch (x) {}
  if (!(await post(JSON.stringify({ v: vid, s: vid.slice(0, 20) + "k", ck, e: [{ t: "link", ts: Date.now() }] })))) return;
  try { await browser.sessionStorage.setItem("_sa_ck", pair); } catch (x) {}
});

analytics.subscribe("checkout_started", (e) => send("checkout_started", e, base(e.data.checkout)));
analytics.subscribe("checkout_contact_info_submitted", (e) => send("checkout_contact_info_submitted", e, base(e.data.checkout)));
analytics.subscribe("checkout_address_info_submitted", (e) => send("checkout_address_info_submitted", e, { ...base(e.data.checkout), country: e.data.checkout.shippingAddress && e.data.checkout.shippingAddress.countryCode, province: e.data.checkout.shippingAddress && e.data.checkout.shippingAddress.provinceCode }));
analytics.subscribe("checkout_shipping_info_submitted", (e) => send("checkout_shipping_info_submitted", e, { ...base(e.data.checkout), method: e.data.checkout.shippingLine && e.data.checkout.shippingLine.title }));
analytics.subscribe("payment_info_submitted", (e) => send("payment_info_submitted", e, base(e.data.checkout)));
analytics.subscribe("checkout_completed", (e) => {
  const c = e.data.checkout;
  const orderId = c.order && c.order.id ? String(c.order.id).split("/").pop() : null;
  send("checkout_completed", e, { ...base(c), orderId, discount: (c.discountApplications || []).map((d) => d.title).slice(0, 5) });
  identifyFrom(c, e);
});
// identify: hashed email and phone, so a shopper's browsers and devices join one journey.
// Sent as soon as contact details are entered, so checkouts that are never finished count too.
const sha = (s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)).then((buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join(""));
const phoneDigits = (p) => { let d = String(p || "").replace(/\D/g, ""); if (d.length === 10) d = "1" + d; return d.length >= 8 && d.length <= 15 ? d : null; };
async function identifyFrom(c, e) {
  if (!c || !(crypto && crypto.subtle)) return;
  const email = c.email && /@/.test(c.email) ? c.email.trim().toLowerCase() : null;
  const phone = phoneDigits(c.phone || (c.shippingAddress && c.shippingAddress.phone) || (c.billingAddress && c.billingAddress.phone));
  if (!email && !phone) return;
  const key = (email || "") + "|" + (phone || "");
  try { if ((await browser.sessionStorage.getItem("_sa_id")) === key) return; await browser.sessionStorage.setItem("_sa_id", key); } catch (x) {}
  const p = { form: "checkout" };
  if (email) p.emailHash = await sha(email);
  if (phone) p.phoneHash = await sha(phone);
  send("identify", e, p);
}
analytics.subscribe("checkout_contact_info_submitted", (e) => identifyFrom(e.data.checkout, e));
// Shopify stopped passing on what is typed in the discount code box (2026-12-23), but a code it refuses comes
// with its message. Only for that box: the value of any other message (a card number, say) is never read.
// A gift card number works like cash, so anything shaped like one is not copied.
const giftCardLike = (v) => /^[a-z0-9]{16}$/i.test(v.replace(/[\s-]/g, "")) && /\d/.test(v);
// A code that is used up is refused without saying which one it was. Shopify still keeps the last refused code on
// the shopper's cart, so it is read from there, and only when that is the cart being checked out.
async function codeOnCart(e) {
  try {
    const id = decodeURIComponent((await browser.cookie.get("cart")) || "");
    const at = (/\/checkouts\/cn\/([^/?#]+)/.exec(where(e)) || [])[1];
    if (!at || id.split("?")[0] !== at) return "";
    const ask = fetch("https://syruvia.com/api/2026-10/graphql.json", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "query($id: ID!) { cart(id: $id) { discountCodes { code applicable } } }", variables: { id: "gid://shopify/Cart/" + id } }),
    }).then((r) => r.json());
    const r = await Promise.race([ask, new Promise((ok) => setTimeout(ok, 2000))]);
    const refused = ((r && r.data && r.data.cart && r.data.cart.discountCodes) || []).filter((d) => !d.applicable);
    return refused.length === 1 ? String(refused[0].code || "").trim() : "";
  } catch (x) { return ""; }
}
analytics.subscribe("alert_displayed", async (e) => {
  const now = Date.now();
  const a = (e.data && e.data.alert) || {};
  const p = { msg: String(a.message || "").slice(0, 200), src: "checkout_alert", target: a.target };
  let code = a.target === "cart.discountCode" && a.value ? String(a.value).trim() : "";
  if (!code && a.target === "cart.discountCode") code = await codeOnCart(e);
  if (code) { if (giftCardLike(code) || cardLike(code)) { p.hidden = true; p.msg = p.msg.split(code).join("(hidden)"); } else p.code = code.slice(0, 60); }
  return send("js_error", e, p, now);
});

// ---- Every move at checkout (Shopify's DOM events inside checkout). Never card numbers or passwords:
// card fields live in Shopify's payment frame and are not reported to pixels at all; anything that looks like
// a card, security code or password is marked hidden here too. The event still fires.
const where = (e) => (e.context && e.context.document && e.context.document.location && e.context.document.location.href) || "";
const atCheckout = (e) => /\/checkouts?\//.test(where(e)) && !/\/thank[-_]?you/.test(where(e));
const SECRET = /card|cc-?(num|csc|exp)|cvv|cvc|csc|expir|security.?code|verification|password|passcode|\bpin\b|otp|one.?time/i;
const cardLike = (v) => { const d = String(v || "").replace(/[\s-]/g, ""); return /^\d{13,19}$/.test(d); };
const label = (el) => (el ? [el.id, el.name].filter(Boolean).join(" ").slice(0, 80) : "");
function field(el) {
  if (!el) return {};
  const o = { id: (el.id || "").slice(0, 80) || undefined, name: (el.name || "").slice(0, 80) || undefined, tag: el.tagName ? String(el.tagName).toLowerCase() : undefined, type: el.type || undefined };
  const v = el.value == null ? "" : String(el.value);
  if (SECRET.test(label(el)) || SECRET.test(el.type || "") || el.type === "password" || cardLike(v)) o.hidden = true;
  else if (v) o.value = v.slice(0, 120);
  if (el.href) o.href = String(el.href).slice(0, 200);
  return o;
}
// Details that got onto the form without typing (the browser's autofill, a saved Shop address, going back) make
// no typing event. Shopify's own step events carry them, so each new detail is sent once per page, with that step.
const known = {};
const plain = (v) => { const s = String(v).toLowerCase().replace(/[^\p{L}\p{N}@]/gu, ""); return /^\d{10,}$/.test(s) ? s.slice(-10) : s; };
function filled(e) {
  const c = e.data && e.data.checkout;
  if (!c) return;
  const a = c.shippingAddress || {}, fields = {};
  const now = {
    contact_email: c.email, contact_phone: c.phone, delivery_first_name: a.firstName, delivery_last_name: a.lastName, delivery_company: a.company,
    delivery_address1: a.address1, delivery_address2: a.address2, delivery_city: a.city, delivery_zone: a.provinceCode || a.province,
    delivery_postal_code: a.zip, delivery_country_code: a.countryCode || a.country, delivery_phone: a.phone,
  };
  for (const k in now) {
    const v = now[k] ? String(now[k]).slice(0, 120) : "";
    if (v && !cardLike(v) && known[k] !== plain(v)) { fields[k] = v; known[k] = plain(v); }
  }
  if (Object.keys(fields).length) send("ck_field", e, { act: "filled", fields });
}
["checkout_started", "checkout_contact_info_submitted", "checkout_address_info_submitted", "checkout_shipping_info_submitted", "payment_info_submitted", "checkout_completed"].forEach((n) => analytics.subscribe(n, filled));
analytics.subscribe("page_viewed", (e) => { if (atCheckout(e)) send("ck_page", e, {}); });
analytics.subscribe("clicked", (e) => { if (atCheckout(e)) send("ck_click", e, { ...field(e.data && e.data.element), x: e.data && e.data.clientX, y: e.data && e.data.clientY }); });
analytics.subscribe("input_focused", (e) => { if (atCheckout(e)) send("ck_field", e, { ...field(e.data && e.data.element), act: "focus" }); });
analytics.subscribe("input_changed", (e) => {
  if (!atCheckout(e)) return;
  const f = field(e.data && e.data.element);
  if (f.id && f.value) known[f.id] = plain(f.value);
  send("ck_field", e, { ...f, act: "change" });
});
analytics.subscribe("form_submitted", (e) => {
  if (!atCheckout(e)) return;
  const f = e.data && e.data.element;
  const fields = f && f.elements ? f.elements.map(field).filter((x) => x.id || x.name).slice(0, 25) : [];
  send("ck_submit", e, { id: f && f.id, action: f && f.action ? String(f.action).slice(0, 200) : undefined, fields });
});
analytics.subscribe("ui_extension_errored", (e) => send("ck_error", e, { msg: String((e.data && e.data.error && e.data.error.message) || "").slice(0, 200), ext: e.data && e.data.error && (e.data.error.extensionName || e.data.error.appName) }));
