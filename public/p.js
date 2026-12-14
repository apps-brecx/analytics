/* Syruvia Analytics storefront pixel. First-party; sends to the collector on our own subdomain.
   Install: <script src="https://t.syruvia.com/p.js" async></script> in theme.liquid (or the app embed). */
(function () {
  "use strict";
  if (window.__sa) return;
  var ORIGIN = document.currentScript && document.currentScript.src ? new URL(document.currentScript.src).origin : "https://t.syruvia.com";
  var ENDPOINT = ORIGIN + "/api/collect";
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
  sess.pi = (sess.pi || 0) + 1; // page-view number within the session (ties recordings to pages)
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
    var body = JSON.stringify({ v: vid, s: sess.id, sw: screen.width, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: navigator.language, mk: marketingAllowed(), e: queue.splice(0, 50) });
    if (useBeacon && navigator.sendBeacon) { navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "text/plain" })); return; }
    fetch(ENDPOINT, { method: "POST", body: body, headers: { "content-type": "text/plain" }, credentials: "include", keepalive: true }).catch(function () {});
  }
  setInterval(function () { flush(false); }, 4000);

  window.__sa = { track: track, flush: flush, vid: vid, sid: function () { return sess.id; }, origin: ORIGIN, page: sess.pi };

  // ---- consent (Shopify Customer Privacy API): skip if analytics is declined
  function allowed() {
    try {
      var cp = window.Shopify && Shopify.customerPrivacy;
      if (cp && typeof cp.analyticsProcessingAllowed === "function") return cp.analyticsProcessingAllowed();
    } catch (e) {}
    return true;
  }
  if (!allowed()) { queue = []; return; }
  // Marketing consent decides whether this visit may be shared with the shopper's Klaviyo profile.
  function marketingAllowed() {
    try {
      var cp = window.Shopify && Shopify.customerPrivacy;
      if (cp && typeof cp.marketingAllowed === "function") return !!cp.marketingAllowed();
    } catch (e) {}
    return undefined;
  }

  // ---- tie this visitor to the cart, so the order carries our id
  function tagCart() {
    if (sess.cartTagged) return;
    fetch("/cart/update.js", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attributes: { _sa_vid: vid, _sa_sid: sess.id } }) })
      .then(function () { sess.cartTagged = true; saveSess(); }).catch(function () {});
  }

  // ---- page and commerce events
  if (isNewSession) track("session_start");
  // signed-in shopper: their Shopify customer id ties this browser to them (once per visit)
  try {
    var cid = (window.__st && __st.cid) || (window.ShopifyAnalytics && ShopifyAnalytics.meta && ShopifyAnalytics.meta.page && ShopifyAnalytics.meta.page.customerId);
    if (cid && sess.cid !== String(cid)) { sess.cid = String(cid); saveSess(); track("identify", { customerId: String(cid), form: "login" }); }
  } catch (e) {}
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
  var lastNet = 0;
  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : input && input.url;
    var p = origFetch.apply(this, arguments);
    lastNet = Date.now();
    try {
      if (url && /\/cart\/add(\.js)?/.test(url)) p.then(function (r) { if (r.ok) { track("add_to_cart", { via: "fetch" }); tagCart(); } }).catch(function () {});
      if (url && /\/cart\/change(\.js)?/.test(url) && init && init.body && /"quantity":\s*0/.test(String(init.body))) track("remove_from_cart");
      if (url && /\/discounts?\//.test(url)) track("discount_tried", { code: decodeURIComponent((url.split("/discount/")[1] || "").split("?")[0]).slice(0, 40) });
    } catch (e) {}
    return p;
  };
  var origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    lastNet = Date.now();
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

  // ---- engagement, scroll reach, every click (for heat maps), rage/dead clicks, errors, speed
  var engaged = false, visibleSince = document.visibilityState === "visible" ? Date.now() : 0, engagedMs = 0;
  function markEngaged() { if (!engaged) { engaged = true; track("engaged"); } }
  setTimeout(function () { if (document.visibilityState === "visible") markEngaged(); }, 10000);
  ["click", "keydown", "scroll", "touchstart"].forEach(function (ev) { window.addEventListener(ev, function () { if (ev !== "scroll" || window.scrollY > 300) markEngaged(); }, { passive: true, once: ev !== "scroll" }); });
  function docH() { return Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0); }
  var maxScroll = 0, maxY = innerHeight, lastScroll = 0;
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      if (visibleSince) engagedMs += Date.now() - visibleSince; visibleSince = 0;
      track("page_hidden", { engagedMs: engagedMs, scroll: maxScroll, maxY: Math.round(maxY), dh: docH(), vw: innerWidth, vh: innerHeight }); engagedMs = 0; flush(true);
    } else visibleSince = Date.now();
  });
  window.addEventListener("scroll", function () {
    lastScroll = Date.now();
    var h = docH() - innerHeight;
    var pct = h > 0 ? Math.round((scrollY / h) * 100) : 100;
    if (scrollY + innerHeight > maxY) maxY = scrollY + innerHeight;
    if (pct > maxScroll) { [25, 50, 75, 100].forEach(function (m) { if (maxScroll < m && pct >= m) track("scroll", { depth: m }); }); maxScroll = pct; }
  }, { passive: true });

  // Anything that looks like an email address or a long number never leaves the page.
  function scrub(t) { return String(t || "").replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "***").replace(/\d[\d\s().-]{6,}\d/g, "***").replace(/\s+/g, " ").trim().slice(0, 60); }
  function describe(el) { return el && el.tagName ? (el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/)[0] : "")).slice(0, 80) : ""; }
  // A CSS path that finds the same element again on a saved copy of the page.
  function cssPath(el) {
    var parts = [];
    while (el && el.nodeType === 1 && el !== document.body && el !== document.documentElement) {
      if (parts.length > 14) return null;
      if (el.id && /^[A-Za-z][\w:-]{0,80}$/.test(el.id)) { parts.unshift('[id="' + el.id + '"]'); return parts.join(">").slice(0, 400); }
      var i = 1, sib = el;
      while ((sib = sib.previousElementSibling)) if (sib.tagName === el.tagName) i++;
      parts.unshift(el.tagName.toLowerCase() + ":nth-of-type(" + i + ")");
      el = el.parentElement;
    }
    parts.unshift("body");
    var out = parts.join(">");
    return out.length > 400 ? null : out;
  }
  var CLICKABLE = "a,button,[role=button],summary,[onclick],input[type=submit],input[type=button],input[type=image]";
  var FIELD = "input,textarea,select,label,option,video,audio";
  function clickProps(e, t, hit) {
    var r = hit.getBoundingClientRect(), dw = document.documentElement.scrollWidth;
    var kb = e.clientX === 0 && e.clientY === 0; // keyboard "click": use the element's centre
    var cx = kb ? r.left + r.width / 2 : e.clientX, cy = kb ? r.top + r.height / 2 : e.clientY;
    var isField = hit.matches && hit.matches("input,textarea,select");
    var label = isField ? (hit.getAttribute("name") || hit.getAttribute("type") || "") : (hit.innerText || hit.getAttribute("aria-label") || hit.getAttribute("alt") || hit.getAttribute("title") || "");
    var href = hit.getAttribute && hit.getAttribute("href");
    return {
      el: describe(hit), text: scrub(label), sel: cssPath(hit),
      x: Math.round(cx + scrollX), y: Math.round(cy + scrollY), dw: dw, dh: docH(), vw: innerWidth,
      fx: r.width ? Math.round(((cx - r.left) / r.width) * 1000) / 1000 : 0.5, fy: r.height ? Math.round(((cy - r.top) / r.height) * 1000) / 1000 : 0.5,
      href: href ? String(href).split("?")[0].slice(0, 120) : undefined,
    };
  }
  var mutated = 0, leaving = false, lastClick = { t: 0, el: "" };
  try { new MutationObserver(function () { mutated = Date.now(); }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true }); } catch (e) {}
  window.addEventListener("beforeunload", function () { leaving = true; });
  window.addEventListener("pagehide", function () { leaving = true; });

  var clicks = [], clickCount = 0, lastRage = 0;
  document.addEventListener("click", function (e) { try { onClick(e); } catch (err) {} }, true);
  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest || e.isTrusted === false) return; // ignore clicks made by scripts
    var el = t.closest(CLICKABLE);
    var hit = el || t;
    var now = Date.now();
    var props = clickProps(e, t, hit);
    lastClick = { t: now, el: props.el };

    // every click, capped per page so a stuck key or game cannot flood us
    if (++clickCount <= 150) {
      var txt = props.text;
      if (el && (/checkout/i.test(txt) || el.name === "checkout")) { tagCart(); props.el = "checkout_button"; track("click", props); flush(true); }
      else track("click", props);
    }

    // rage click: 3+ fast clicks on one spot while the page does nothing, or 5+ regardless
    if (e.clientX === 0 && e.clientY === 0) return;
    clicks.push({ t: now, x: e.clientX, y: e.clientY }); clicks = clicks.filter(function (c) { return now - c.t < 2000; });
    var near = clicks.filter(function (c) { return Math.abs(c.x - e.clientX) < 30 && Math.abs(c.y - e.clientY) < 30; });
    var fast = near.filter(function (c) { return now - c.t < 1000; });
    var silent = fast.length >= 3 && mutated < fast[0].t && lastNet < fast[0].t;
    if (silent || near.length >= 5) {
      var rp = {}; for (var k in props) rp[k] = props[k];
      rp.n = near.length; rp.resp = silent ? 0 : 1; track("rage_click", rp); clicks = []; lastRage = now;
    }

    // dead click: something that looks clickable was clicked and nothing at all happened
    if (t.closest(FIELD)) return;
    var a = t.closest("a[href]");
    if (a && (a.target === "_blank" || /^(mailto|tel|sms|javascript):/i.test(a.getAttribute("href") || ""))) return;
    var looks = !!el || t.tagName === "IMG";
    if (!looks) { try { looks = getComputedStyle(t).cursor === "pointer"; } catch (err) {} }
    if (!looks) return;
    var before = location.href, sel = String(window.getSelection ? window.getSelection() : "");
    setTimeout(function () {
      if (leaving || location.href !== before || mutated >= now || lastNet >= now || lastScroll >= now) return;
      if (Math.abs(lastRage - now) < 2500) return; // already reported as a rage click
      if (String(window.getSelection ? window.getSelection() : "") !== sel) return;
      track("dead_click", props);
    }, 900);
  }

  // errors: each distinct message once per page; note when one follows a click
  var seenErr = {}, errCount = 0;
  function onErr(msg, src, line) {
    msg = String(msg || "").slice(0, 200);
    var k = msg + "|" + line;
    if (seenErr[k] || ++errCount > 20) return;
    seenErr[k] = 1;
    var p = { msg: msg, src: String(src || "").slice(0, 200), line: line };
    if (Date.now() - lastClick.t < 1500) p.afterClick = lastClick.el;
    track("js_error", p);
  }
  window.addEventListener("error", function (e) { onErr(e.message, e.filename, e.lineno); });
  window.addEventListener("unhandledrejection", function (e) { onErr(e.reason && e.reason.message || e.reason, "promise"); });

  // ---- session recording: loaded separately so the page is never slowed down. The server
  // decides whether recording is on; account and checkout pages are never recorded.
  if (!/^\/(account|challenge|checkouts?|orders|tools|\d+\/(checkouts|orders))(\/|$)/i.test(path) && window.MutationObserver && window.fetch) {
    var startRec = function () {
      var sc = document.createElement("script");
      sc.src = ORIGIN + "/rec.js"; sc.async = true;
      (document.head || document.documentElement).appendChild(sc);
    };
    // wait for a quiet moment so the recorder never competes with the page's own loading
    var idle = function () { if (window.requestIdleCallback) requestIdleCallback(startRec, { timeout: 1500 }); else setTimeout(startRec, 400); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", idle); else idle();
  }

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
