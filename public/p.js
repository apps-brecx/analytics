/* Syruvia Analytics storefront pixel. First-party; sends to the collector on our own subdomain.
   Install: <script src="https://t.syruvia.com/p.js" async></script> in theme.liquid (or the app embed). */
(function () {
  "use strict";
  if (window.__sa) return;
  var ENDPOINT = (document.currentScript && document.currentScript.src ? new URL(document.currentScript.src).origin : "https://t.syruvia.com") + "/api/collect";
  var VID = "_sa_vid", SKEY = "_sa_s", IDLE = 30 * 60 * 1000;
  var CLICK_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "gclid", "gbraid", "wbraid", "ttclid", "ScCid", "msclkid", "epik", "_kx"];

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
    return (Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).slice(0, 32);
  }
  function getCookie(n) { var m = document.cookie.match(new RegExp("(?:^|; )" + n + "=([^;]*)")); return m ? decodeURIComponent(m[1]) : null; }
  function setCookie(n, v) { var d = location.hostname.replace(/^www\./, ""); document.cookie = n + "=" + v + "; path=/; max-age=34128000; samesite=lax; domain=." + d; }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  // visitor id: server cookie > local copy > new
  var vid = getCookie(VID) || store(VID) || uuid();
  setCookie(VID, vid); store(VID, vid);

  // session id: new after 30 min idle, or when a new campaign/click id arrives
  var qs = new URLSearchParams(location.search);
  var campaignSig = CLICK_KEYS.map(function (k) { return qs.get(k) || ""; }).join("|");
  var hasCampaign = campaignSig.replace(/\|/g, "") !== "";
  var sess = null;
  try { sess = JSON.parse(store(SKEY) || "null"); } catch (e) {}
  var now = Date.now();
  var isNewSession = !sess || now - sess.last > IDLE || (hasCampaign && sess.sig !== campaignSig);
  if (isNewSession) sess = { id: uuid(), sig: hasCampaign ? campaignSig : "", last: now, cartTagged: false };
  sess.last = now;
  function saveSess() { store(SKEY, JSON.stringify(sess)); }
  saveSess();

  var queue = [];
  function track(t, p) {
    queue.push({ t: t, ts: Date.now(), url: location.href, ref: document.referrer || null, p: p || undefined });
    sess.last = Date.now(); saveSess();
    if (queue.length >= 10) flush();
  }
  function flush(useBeacon) {
    if (!queue.length) return;
    var body = JSON.stringify({ v: vid, s: sess.id, sw: screen.width, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: navigator.language, e: queue.splice(0, 50) });
    if (useBeacon && navigator.sendBeacon) { navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "text/plain" })); return; }
    fetch(ENDPOINT, { method: "POST", body: body, headers: { "content-type": "text/plain" }, credentials: "include", keepalive: true }).catch(function () {});
  }
  setInterval(function () { flush(false); }, 4000);

  window.__sa = { track: track, flush: flush, vid: vid, sid: function () { return sess.id; } };

  // ---- consent (Shopify Customer Privacy API): skip if analytics is declined
  function allowed() {
    try {
      var cp = window.Shopify && Shopify.customerPrivacy;
      if (cp && typeof cp.analyticsProcessingAllowed === "function") return cp.analyticsProcessingAllowed();
    } catch (e) {}
    return true;
  }
  if (!allowed()) { queue = []; return; }

  // ---- tie this visitor to the cart, so the order carries our id
  function tagCart() {
    if (sess.cartTagged) return;
    fetch("/cart/update.js", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attributes: { _sa_vid: vid, _sa_sid: sess.id } }) })
      .then(function () { sess.cartTagged = true; saveSess(); }).catch(function () {});
  }

  // ---- page and commerce events
  if (isNewSession) track("session_start");
  track("page_view", { title: document.title.slice(0, 200) });
  var meta = (window.ShopifyAnalytics && ShopifyAnalytics.meta) || {};
  var path = location.pathname;
  if (meta.product || /\/products\//.test(path)) {
    var pr = meta.product || {};
    track("product_viewed", { productId: pr.id ? String(pr.id) : null, title: (pr.type || "") + "", variants: pr.variants ? pr.variants.length : null, price: pr.variants && pr.variants[0] ? pr.variants[0].price / 100 : null });
  } else if (/\/collections\//.test(path)) track("collection_viewed", { handle: path.split("/collections/")[1] });
  else if (/^\/cart\/?$/.test(path)) { track("cart_viewed"); tagCart(); }
  else if (/^\/search/.test(path)) track("search_submitted", { q: (qs.get("q") || "").slice(0, 100), results: document.querySelectorAll("[data-search-result], .search-result, .product-card, .card-wrapper").length });

  // add to cart: Ajax API calls and plain forms
  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : input && input.url;
    var p = origFetch.apply(this, arguments);
    try {
      if (url && /\/cart\/add(\.js)?/.test(url)) p.then(function (r) { if (r.ok) { track("add_to_cart", { via: "fetch" }); tagCart(); } }).catch(function () {});
      if (url && /\/cart\/change(\.js)?/.test(url) && init && init.body && /"quantity":\s*0/.test(String(init.body))) track("remove_from_cart");
      if (url && /\/discounts?\//.test(url)) track("discount_tried", { code: decodeURIComponent((url.split("/discount/")[1] || "").split("?")[0]).slice(0, 40) });
    } catch (e) {}
    return p;
  };
  var origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    try { if (url && /\/cart\/add(\.js)?/.test(url)) this.addEventListener("load", function () { if (this.status < 300) { track("add_to_cart", { via: "xhr" }); tagCart(); } }); } catch (e) {}
    return origOpen.apply(this, arguments);
  };
  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (!f || !f.action) return;
    if (/\/cart\/add/.test(f.action)) { track("add_to_cart", { via: "form" }); tagCart(); flush(true); }
    if (/\/cart/.test(f.action) && f.querySelector("[name=checkout]")) { tagCart(); flush(true); }
    // identify: hash any email typed into a newsletter/login/contact form, client-side
    var em = f.querySelector("input[type=email]");
    if (em && em.value && /@/.test(em.value) && window.crypto && crypto.subtle) {
      crypto.subtle.digest("SHA-256", new TextEncoder().encode(em.value.trim().toLowerCase())).then(function (buf) {
        var hex = Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
        track("identify", { emailHash: hex, form: (f.id || f.className || "").toString().slice(0, 60) }); flush(true);
      });
    }
  }, true);

  // ---- engagement, scroll, rage/dead clicks, errors, speed
  var engaged = false, visibleSince = document.visibilityState === "visible" ? Date.now() : 0, engagedMs = 0;
  function markEngaged() { if (!engaged) { engaged = true; track("engaged"); } }
  setTimeout(function () { if (document.visibilityState === "visible") markEngaged(); }, 10000);
  ["click", "keydown", "scroll", "touchstart"].forEach(function (ev) { window.addEventListener(ev, function () { if (ev !== "scroll" || window.scrollY > 300) markEngaged(); }, { passive: true, once: ev !== "scroll" }); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      if (visibleSince) engagedMs += Date.now() - visibleSince; visibleSince = 0;
      track("page_hidden", { engagedMs: engagedMs, scroll: maxScroll }); engagedMs = 0; flush(true);
    } else visibleSince = Date.now();
  });
  var maxScroll = 0;
  window.addEventListener("scroll", function () {
    var h = document.documentElement.scrollHeight - innerHeight;
    var pct = h > 0 ? Math.round((scrollY / h) * 100) : 100;
    if (pct > maxScroll) { [25, 50, 75, 100].forEach(function (m) { if (maxScroll < m && pct >= m) track("scroll", { depth: m }); }); maxScroll = pct; }
  }, { passive: true });

  var clicks = [];
  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest ? e.target.closest("a,button,[role=button],input,select,label,summary") : null;
    var t = Date.now(); clicks.push({ t: t, x: e.clientX, y: e.clientY }); clicks = clicks.filter(function (c) { return t - c.t < 1000; });
    var desc = e.target && e.target.tagName ? (e.target.tagName.toLowerCase() + (e.target.id ? "#" + e.target.id : "") + (typeof e.target.className === "string" && e.target.className ? "." + e.target.className.split(" ")[0] : "")).slice(0, 80) : "";
    if (clicks.length >= 3 && clicks.every(function (c) { return Math.abs(c.x - e.clientX) < 30 && Math.abs(c.y - e.clientY) < 30; })) { track("rage_click", { el: desc, text: (e.target.innerText || "").trim().slice(0, 60) }); clicks = []; }
    if (el) {
      var txt = (el.innerText || el.value || "").trim().slice(0, 60);
      if (/checkout/i.test(txt) || el.name === "checkout") { tagCart(); track("click", { el: "checkout_button", text: txt }); flush(true); }
    } else if (e.target && !e.target.closest("input,textarea")) {
      var before = location.href;
      setTimeout(function () { if (location.href === before && !document.querySelector("[aria-expanded=true]:focus")) track("dead_click", { el: desc }); }, 600);
    }
  }, true);

  window.addEventListener("error", function (e) { track("js_error", { msg: String(e.message || "").slice(0, 200), src: String(e.filename || "").slice(0, 200), line: e.lineno }); });
  window.addEventListener("unhandledrejection", function (e) { track("js_error", { msg: String(e.reason && e.reason.message || e.reason || "").slice(0, 200), src: "promise" }); });

  try {
    var vitals = {};
    new PerformanceObserver(function (l) { var es = l.getEntries(); var last = es[es.length - 1]; if (last) vitals.lcp = Math.round(last.startTime); }).observe({ type: "largest-contentful-paint", buffered: true });
    var cls = 0; new PerformanceObserver(function (l) { l.getEntries().forEach(function (x) { if (!x.hadRecentInput) cls += x.value; }); vitals.cls = Math.round(cls * 1000) / 1000; }).observe({ type: "layout-shift", buffered: true });
    var inp = 0; new PerformanceObserver(function (l) { l.getEntries().forEach(function (x) { if (x.duration > inp) inp = x.duration; }); vitals.inp = Math.round(inp); }).observe({ type: "event", buffered: true, durationThreshold: 40 });
    var nav = performance.getEntriesByType("navigation")[0];
    document.addEventListener("visibilitychange", function once() {
      if (document.visibilityState !== "hidden") return;
      document.removeEventListener("visibilitychange", once);
      if (nav) { vitals.ttfb = Math.round(nav.responseStart); vitals.load = Math.round(nav.loadEventEnd); }
      track("web_vitals", vitals); flush(true);
    });
  } catch (e) {}

  window.addEventListener("pagehide", function () { flush(true); });
  setTimeout(function () { flush(false); }, 1500);
})();
