// Syruvia Analytics: Shopify custom pixel (Settings > Customer events > Add custom pixel).
// Captures the checkout steps the storefront script cannot see, and the purchase.
// Paste this whole file as the pixel code. Permission: "Not required" for analytics data we own,
// or "Analytics" if you want it to respect cookie consent.
const ENDPOINT = "https://t.syruvia.com/api/collect";

async function ids(checkout) {
  const attrs = (checkout && checkout.attributes) || [];
  const attr = (k) => (attrs.find((a) => a.key === k) || {}).value;
  let vid = attr("_sa_vid") || (await browser.cookie.get("_sa_vid"));
  let sid = attr("_sa_sid");
  if (!sid) {
    try { const s = JSON.parse((await browser.localStorage.getItem("_sa_s")) || "null"); sid = s && s.id; } catch (e) {}
  }
  if (!vid) { vid = "ck" + (checkout && checkout.token ? checkout.token.replace(/[^A-Za-z0-9]/g, "").slice(0, 30) : Date.now().toString(36)); }
  if (!sid) sid = vid.slice(0, 20) + "c";
  return { vid, sid };
}

async function send(type, event, props) {
  const checkout = event.data && event.data.checkout;
  const { vid, sid } = await ids(checkout);
  const body = JSON.stringify({
    v: vid, s: sid,
    e: [{ t: type, ts: Date.now(), url: (event.context && event.context.document && event.context.document.location && event.context.document.location.href) || "", p: props }],
  });
  try { await fetch(ENDPOINT, { method: "POST", body, headers: { "content-type": "text/plain" }, keepalive: true }); } catch (e) {}
}

const money = (m) => (m && m.amount != null ? Number(m.amount) : null);
const base = (c) => ({
  value: money(c && c.totalPrice), subtotal: money(c && c.subtotalPrice), shipping: money(c && c.shippingLine && c.shippingLine.price),
  items: c && c.lineItems ? c.lineItems.reduce((a, l) => a + l.quantity, 0) : null, token: c && c.token,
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
  // identify: hashed email, so a buyer's devices join one journey
  const email = c.email;
  if (email && crypto && crypto.subtle) {
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase())).then((buf) => {
      const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      send("identify", e, { emailHash: hex, form: "checkout" });
    });
  }
});
analytics.subscribe("alert_displayed", (e) => send("js_error", e, { msg: String((e.data && e.data.alert && e.data.alert.message) || "").slice(0, 200), src: "checkout_alert", target: e.data && e.data.alert && e.data.alert.target }));
