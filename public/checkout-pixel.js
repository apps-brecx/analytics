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

async function send(type, event, props) {
  const checkout = event.data && event.data.checkout;
  const ck = cleanCk(event.clientId);
  const { vid, sid } = await ids(checkout, ck);
  const body = JSON.stringify({
    v: vid, s: sid, ck: ck || undefined,
    e: [{ t: type, ts: Date.now(), url: (event.context && event.context.document && event.context.document.location && event.context.document.location.href) || "", p: props }],
  });
  await post(body);
}

const money = (m) => (m && m.amount != null ? Number(m.amount) : null);
const base = (c) => ({
  value: money(c && c.totalPrice), subtotal: money(c && c.subtotalPrice), shipping: money(c && c.shippingLine && c.shippingLine.price),
  items: c && c.lineItems ? c.lineItems.reduce((a, l) => a + l.quantity, 0) : null, token: c && c.token,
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
analytics.subscribe("alert_displayed", (e) => send("js_error", e, { msg: String((e.data && e.data.alert && e.data.alert.message) || "").slice(0, 200), src: "checkout_alert", target: e.data && e.data.alert && e.data.alert.target }));
