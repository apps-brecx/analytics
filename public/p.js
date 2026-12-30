/* Syruvia Analytics storefront pixel. Ours end to end: our script, our server, our database.
   Loaded by the small loader in theme.liquid (storefront/theme-loader.html), first choice
   https://syruvia.com/sv/l.js: the store's own site, through our Cloudflare worker (edge/worker.js),
   so Safari keeps our server-set ID for 400 days and blockers can't block it without blocking the
   store. Then t.syruvia.com/sv/l.js, then our server's Render address.
   Paths under /sv/ are deliberately plain so filter lists don't match them. */
(function () {
  "use strict";
  if (window.__sa) return;
  var SRC = new URL(document.currentScript && document.currentScript.src ? document.currentScript.src : "https://t.syruvia.com/p.js");
  var ORIGIN = SRC.origin, SUB = "https://t.syruvia.com", RENDER = "https://syruvia-analytics-va4s.onrender.com";
  var PLAIN = /\/sv\/[^\/]*$/.test(SRC.pathname);
  var BASE = PLAIN ? ORIGIN + SRC.pathname.replace(/\/[^\/]*$/, "") : ORIGIN;
  var ENDPOINT = PLAIN ? BASE + "/e" : ORIGIN + "/api/collect";
  // A second address for the same server, used when the first is blocked or down.
  var FALLBACK = (ORIGIN === SUB ? RENDER : SUB) + "/sv/e";
  var SAME_SITE = ORIGIN === location.origin; // served through syruvia.com itself: the server owns the ID cookie
  // The store's Cloudflare route has a free allowance of 100,000 requests a day, and bots running
  // our script used it up. On our own site only one send per visit goes through it: the one that
  // renews the long-lived ID cookie, and only once the visitor has shown they are a person. Every
  // other send goes straight to our server ("nc": don't touch the cookie, so Safari's 7-day cap
  // for other addresses never lands on it).
  // The script itself may come from t.syruvia.com (the store's Cloudflare rule sends /sv/l.js there
  // so script loads don't use the allowance either); on syruvia.com the cookie send still goes
  // through the store's own /sv/e.
  var STORE = PLAIN && (SAME_SITE || /^(www\.)?syruvia\.com$/.test(location.hostname));
  var STORE_E = SAME_SITE ? ENDPOINT : location.origin + "/sv/e";
  var DIRECT = STORE ? SUB + "/sv/e" : ENDPOINT, DIRECT2 = STORE ? RENDER + "/sv/e" : FALLBACK;
  // Recordings go straight to our server, not through the store's Cloudflare route, so they never
  // use up its free daily request allowance (the visitor ID depends on that route).
  var REC_BASE = PLAIN && SAME_SITE ? SUB + "/sv" : BASE;
  var VID = "_sa_vid", VBAK = "_sa_vb", SKEY = "_sa_s", QKEY = "_sa_q", IDLE = 30 * 60 * 1000;
  var CLICK_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id", "fbclid", "gclid", "gbraid", "wbraid", "dclid", "ttclid", "ScCid", "sccid", "msclkid", "epik", "twclid", "li_fat_id", "rdt_cid", "irclickid", "_kx"];

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
    return (Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).slice(0, 32);
  }
  function getCookie(n) { var m = document.cookie.match(new RegExp("(?:^|; )" + n + "=([^;]*)")); return m ? decodeURIComponent(m[1]) : null; }
  function setCookie(n, v) { var d = location.hostname.replace(/^www\./, ""); document.cookie = n + "=" + v + "; path=/; max-age=34128000; samesite=lax; domain=." + d; }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function sstore(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } }
  var VALID = /^[A-Za-z0-9_-]{8,64}$/;
  function ok(v) { return v && VALID.test(v) ? v : null; }

  // Visitor ID, kept in several places so losing one doesn't lose the shopper:
  // the server-set cookie (longest lived), a backup cookie, local storage, tab storage and a
  // browser database. Whichever copy survives brings the others back.
  var found = ok(getCookie(VID)) || ok(getCookie(VBAK)) || ok(store(VID)) || ok(sstore(VID));
  var vid = found || uuid();
  function idb(fn) {
    try {
      var rq = indexedDB.open("_sa", 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore("kv"); };
      rq.onsuccess = function () { try { fn(rq.result.transaction("kv", "readwrite").objectStore("kv")); } catch (e) {} };
    } catch (e) {}
  }
  function keep(v, skipDb) {
    // A cookie written by script is capped at 7 days in Safari, so on our own site we never
    // overwrite the server's cookie from script; the server renews it on every visit.
    if (!STORE || !getCookie(VID)) setCookie(STORE ? VBAK : VID, v);
    if (!STORE) setCookie(VBAK, v);
    store(VID, v); sstore(VID, v);
    if (!skipDb) idb(function (kv) { kv.put(v, "vid"); });
  }
  if (found) keep(vid);
  else {
    // No copy left except maybe the browser database, which answers a moment later. If it has
    // our earlier ID, the next pages go back to it and the server joins the two IDs as one browser.
    keep(vid, true);
    idb(function (kv) {
      var g = kv.get("vid");
      g.onsuccess = function () {
        var old = ok(g.result);
        if (old && old !== vid) {
          // the server joins the two IDs and puts the earlier one back in its cookie
          track("link", { prev: old }); flush(false);
          vid = old; if (window.__sa) window.__sa.vid = old; keep(old, true);
        }
        else kv.put(vid, "vid");
      };
    });
  }

  // session id: new only after 30 min without activity. A new ad or email click in the middle of
  // a visit (or coming back from checkout with a tracking link) stays in the same visit, so the
  // recording carries on as one; the click is still counted, as a campaign_click event.
  var qs = new URLSearchParams(location.search);
  var campaignSig = CLICK_KEYS.map(function (k) { return qs.get(k) || ""; }).join("|");
  var hasCampaign = campaignSig.replace(/\|/g, "") !== "";
  var sess = null;
  try { sess = JSON.parse(store(SKEY) || "null"); } catch (e) {}
  var now = Date.now();
  var isNewSession = !sess || now - sess.last > IDLE;
  var newClick = !isNewSession && hasCampaign && sess.sig !== campaignSig;
  if (isNewSession) sess = { id: uuid(), sig: hasCampaign ? campaignSig : "", last: now, cartTagged: false };
  if (newClick) sess.sig = campaignSig;
  sess.last = now;
  sess.pi = (sess.pi || 0) + 1; // page-view number within the session (ties recordings to pages)
  function saveSess() { store(SKEY, JSON.stringify(sess)); }
  saveSess();

  var queue = [];
  function track(t, p) {
    if (t === "moved") sess.hp = true; // only a real (trusted) mouse move, touch, wheel or key: see below
    queue.push({ t: t, ts: Date.now(), url: location.href, ref: document.referrer || null, p: p || undefined });
    sess.last = Date.now(); saveSess();
    if (queue.length >= 10) flush();
  }
  // Events that could not be sent wait in local storage (up to a day) and go with the next page.
  function pending() { try { var q = JSON.parse(store(QKEY) || "[]"); return Array.isArray(q) ? q : []; } catch (e) { return []; } }
  function park(batch) {
    var q = pending().concat([batch]).filter(function (b) { return b && b.e && Date.now() - b.e[0].ts < 864e5; });
    store(QKEY, JSON.stringify(q.slice(-20)));
  }
  var origFetch0 = window.fetch;
  function post(url, body) {
    var opts = { method: "POST", body: body, headers: { "content-type": "text/plain" }, credentials: "include", keepalive: body.length < 60000 };
    var req = function (o) { return origFetch0.call(window, url, o); };
    var first;
    try { first = req(opts); } catch (e) { first = Promise.reject(e); }
    // The browser allows only 64 KB of keepalive sends at once (shared with the recorder's uploads) and
    // refuses the rest on the spot: send those again as an ordinary request.
    return first.catch(function (e) { if (!opts.keepalive) throw e; opts.keepalive = false; return req(opts); })
      .then(function (r) { if (!r.ok) throw new Error("status " + r.status); return r; });
  }
  // Does this send renew the ID cookie through the store's own site? Once per visit for a person,
  // again if the cookie lost our ID (e.g. the browser database brought back an older one); never
  // more than 3 sends a visit, so a browser that refuses cookies or a route that is down costs little.
  // Some headless browsers fake input events and keep no storage between pages, so also: one try a
  // page, and only where cookies work at all (else there is nothing to renew).
  var pageTry = 0;
  function viaStore() {
    return STORE && sess.hp && !pageTry && (sess.ct || 0) < 2 && navigator.cookieEnabled && !!(getCookie(VBAK) || getCookie(VID)) && (!sess.ck || getCookie(VID) !== vid);
  }
  function send(batch, useBeacon) {
    delete batch.nc;
    if (viaStore()) {
      pageTry = 1; sess.ct = (sess.ct || 0) + 1; saveSess();
      post(STORE_E, JSON.stringify(batch)).then(function () { sess.ck = 1; saveSess(); }, function () { direct(batch, false, true); });
      return;
    }
    direct(batch, useBeacon, STORE);
  }
  function direct(batch, useBeacon, nc) {
    if (nc) batch.nc = 1;
    var body = JSON.stringify(batch);
    if (useBeacon && navigator.sendBeacon && navigator.sendBeacon(DIRECT, new Blob([body], { type: "text/plain" }))) return;
    post(DIRECT, body).catch(function () {
      // the first address failed (or is blocked): try the second, then keep it for later
      post(DIRECT2, body).catch(function () { park(batch); });
    });
  }
  function flush(useBeacon) {
    if (!queue.length) return;
    send({ v: vid, s: sess.id, sw: screen.width, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: navigator.language, mk: marketingAllowed(), e: queue.splice(0, 50) }, useBeacon);
  }
  function resend() {
    var q = pending(); if (!q.length) return;
    store(QKEY, "[]");
    q.forEach(function (b) { b.q = true; send(b, false); });
  }
  setInterval(function () { flush(false); }, 4000);

  window.__sa = { track: track, flush: flush, vid: vid, sid: function () { return sess.id; }, origin: ORIGIN, page: sess.pi, recUrl: PLAIN ? REC_BASE + "/re" : ORIGIN + "/api/rec",
    // used by the recorder when the first upload address fails (blocked or down)
    recUrl2: PLAIN ? (SAME_SITE ? RENDER + "/sv/re" : (ORIGIN === SUB ? RENDER : SUB) + "/sv/re") : null };

  // ---- "Replay" on a recording (our dashboard) opened this page: a second script sets the store up the way
  // that shopper had it (public/store-replay.js). The visit is the team's, never counted.
  var REPLAY = /^#sa_replay=/.test(location.hash || "") || !!sstore("_sa_rp");
  if (REPLAY) {
    sstore("_sa_in", "replay");
    if (getCookie("_sa_staff") !== "0") { store("_sa_staff", "1"); setCookie("_sa_staff", "1"); } // other tabs of the same window too
    window.__sa.cartIds = { _sa_vid: vid, _sa_sid: sess.id };
    var rps = document.createElement("script");
    rps.async = true; rps.src = PLAIN ? REC_BASE + "/rp.js" : ORIGIN + "/store-replay.js";
    (document.head || document.documentElement).appendChild(rps);
  }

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
  // After an order Shopify starts a new cart (new "cart" cookie): tag that one too, so a second
  // order in the same visit is tied to it as well.
  if (sess.cartTagged && sess.cartTok && getCookie("cart") && getCookie("cart") !== sess.cartTok) { sess.cartTagged = false; saveSess(); }
  function tagCart() {
    if (sess.cartTagged) return;
    fetch("/cart/update.js", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attributes: { _sa_vid: vid, _sa_sid: sess.id } }) })
      .then(function () { sess.cartTagged = true; sess.cartTok = getCookie("cart"); saveSess(); }).catch(function () {});
  }

  // ---- page and commerce events
  // A few facts that tell a real browser from a bot (lib/bot-score.ts): driven by software (webdriver),
  // window and screen size, plugins, CPU count. Nothing that identifies the person.
  var botFacts = function () {
    var f = {};
    try { f.wd = navigator.webdriver ? 1 : 0; f.ow = window.outerWidth || 0; f.sw = screen.width; f.sh = screen.height; f.pl = navigator.plugins ? navigator.plugins.length : -1; f.hc = navigator.hardwareConcurrency || 0; f.cr = window.chrome ? 1 : 0; } catch (e) {}
    return f;
  };
  if (isNewSession) track("session_start", botFacts());
  else if (newClick) track("campaign_click");
  // signed-in shopper: their Shopify customer id ties this browser to them (once per visit)
  try {
    var cid = (window.__st && __st.cid) || (window.ShopifyAnalytics && ShopifyAnalytics.meta && ShopifyAnalytics.meta.page && ShopifyAnalytics.meta.page.customerId);
    if (cid && sess.cid !== String(cid)) { sess.cid = String(cid); saveSess(); track("identify", { customerId: String(cid), form: "login" }); }
  } catch (e) {}
  track("page_view", { title: document.title.slice(0, 200) });

  // ---- the team's own visits: not recorded, and left out of the numbers (server: lib/internal-traffic.ts).
  // A team browser has the _sa_staff cookie: "1" set by our dashboard (every browser signed in to it)
  // or by opening syruvia.com/?sa_internal=1 (phones); "0" means count it like a shopper. Local storage
  // keeps a copy, because Safari drops cookies written by script after 7 days.
  var STAFF = "_sa_staff", sw = qs.get("sa_internal");
  if (sw === "1" || sw === "0") setCookie(STAFF, sw);
  var staffC = getCookie(STAFF), staffS = store(STAFF);
  if (staffC === "1" || staffC === "0") store(STAFF, staffC);
  else if (staffS === "1") setCookie(STAFF, "1");
  var inWhy = REPLAY ? "replay" : (staffC || staffS) === "1" ? "browser" : null;
  try { if (!inWhy && window.Shopify && (Shopify.designMode || (Shopify.theme && Shopify.theme.role && Shopify.theme.role !== "main"))) inWhy = "editor"; } catch (e) {}
  if (!inWhy && /[?&](oseid|preview_theme_id|vfs_theme_preview|_fd=0|dripline_preview)/.test(location.search)) inWhy = "preview";
  if (!inWhy && /^https:\/\/admin\.shopify\.com\//.test(document.referrer)) inWhy = "admin";
  // the visit was marked earlier (this tab), e.g. our server saw a team address
  if (!inWhy && (sess.inWhy || sstore("_sa_in"))) inWhy = sess.inWhy || sstore("_sa_in");
  window.__sa.internal = function (why) {
    if (window.__sa.isInternal) return;
    window.__sa.isInternal = why; window.__sa.recStage = "team";
    sess.inWhy = why; saveSess(); sstore("_sa_in", why);
    track("internal", { why: why }); flush(false);
  };
  if (inWhy) window.__sa.internal(inWhy);

  var meta = (window.ShopifyAnalytics && ShopifyAnalytics.meta) || {};
  var path = location.pathname;
  if (meta.product || /\/products\//.test(path)) {
    var pr = meta.product || {};
    track("product_viewed", { productId: pr.id ? String(pr.id) : null, title: (pr.type || "") + "", variants: pr.variants ? pr.variants.length : null, price: pr.variants && pr.variants[0] ? pr.variants[0].price / 100 : null });
  } else if (/\/collections\//.test(path)) track("collection_viewed", { handle: path.split("/collections/")[1] });
  else if (/^\/cart\/?$/.test(path)) { track("cart_viewed"); tagCart(); }
  else if (/^\/search/.test(path)) track("search_submitted", { q: maskBits(qs.get("q") || "").slice(0, 100), results: document.querySelectorAll("[data-search-result], .search-result, .product-card, .card-wrapper").length });

  // What is in the cart, saved with the visit whenever it changed ("Replay" on a recording rebuilds it):
  // variants, quantities, pack choices and discount codes. Read once the store has answered; also on the first
  // page of a visit that comes back to a cart, and on the page after a cart form or a code was sent.
  var cartT = 0;
  function saveCart(wait) {
    clearTimeout(cartT);
    cartT = setTimeout(function () {
      origFetch0.call(window, "/cart.js", { headers: { accept: "application/json" } }).then(function (r) { return r.json(); }).then(function (c) {
        if (!c || !Array.isArray(c.items)) return;
        var items = c.items.slice(0, 40).map(function (i) {
          var o = { v: i.variant_id, q: i.quantity }, p = i.properties || {}, k, n = 0;
          for (k in p) if (p[k] != null && p[k] !== "" && typeof p[k] !== "object" && n++ < 30) { o.p = o.p || {}; o.p[k.slice(0, 80)] = String(p[k]).replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "***").slice(0, 200); }
          if (i.selling_plan_allocation && i.selling_plan_allocation.selling_plan) o.sp = i.selling_plan_allocation.selling_plan.id;
          return o;
        });
        var codes = (c.discount_codes || []).filter(function (d) { return d && d.code; }).map(function (d) { return String(d.code).slice(0, 60); }).slice(0, 5);
        // A code the store or the checkout refused stays on the cart as "not applicable". The checkout never says which
        // code was used up, so this is where we learn it, once the shopper is back on the store.
        var refused = (c.discount_codes || []).filter(function (d) { return d && d.code && d.applicable === false; }).map(function (d) { return String(d.code).slice(0, 60); }).slice(0, 5);
        var sig = JSON.stringify(refused.length ? [items, codes, refused] : [items, codes]);
        sess.cd = 0;
        if (sig !== sess.cart) { var had = sess.cart; sess.cart = sig; if (had || items.length || codes.length) track("cart", { items: items, codes: codes, refused: refused.length ? refused : undefined }); }
        saveSess();
      }).catch(function () {});
    }, wait);
  }
  function cartSent() { sess.cd = 1; saveSess(); }
  if (sess.cd || (!sess.cart && getCookie("cart")) || /\/checkouts?\//.test(document.referrer)) saveCart(800);
  // Back from checkout with the browser's back button: the page is shown again without loading.
  window.addEventListener("pageshow", function (e) { if (e.persisted && sess.cd) saveCart(800); });

  // add to cart: Ajax API calls and plain forms
  var CART_CALL = /\/cart\/(add|change|clear|update)(\.js)?([?#]|$)/;
  var lastNet = 0;
  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : input && input.url;
    var p = origFetch.apply(this, arguments);
    lastNet = Date.now();
    try {
      if (url && /\/cart\/add(\.js)?/.test(url)) p.then(function (r) { if (r.ok) { track("add_to_cart", { via: "fetch" }); tagCart(); } }).catch(function () {});
      if (url && CART_CALL.test(url)) p.then(function (r) { if (r.ok) saveCart(300); }).catch(function () {});
      if (url && /\/cart\/change(\.js)?/.test(url) && init && init.body && /"quantity":\s*0/.test(String(init.body))) track("remove_from_cart");
      if (url && /\/discounts?\//.test(url)) track("discount_tried", { code: decodeURIComponent((url.split("/discount/")[1] || "").split("?")[0]).slice(0, 40) });
    } catch (e) {}
    return p;
  };
  var origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    lastNet = Date.now();
    try { if (url && CART_CALL.test(url)) this.addEventListener("load", function () { if (this.status < 300) saveCart(300); }); } catch (e) {}
    try { if (url && /\/cart\/add(\.js)?/.test(url)) this.addEventListener("load", function () { if (this.status < 300) { track("add_to_cart", { via: "xhr" }); tagCart(); } }); } catch (e) {}
    return origOpen.apply(this, arguments);
  };
  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (!f || !f.action) return;
    if (/\/(cart|discount)(\/|$|\?)/.test(f.action) || (f.querySelector && f.querySelector("[name=discount]"))) cartSent();
    if (/\/cart\/add/.test(f.action)) { track("add_to_cart", { via: "form" }); tagCart(); flush(true); }
    if (/\/cart/.test(f.action) && f.querySelector("[name=checkout]")) { tagCart(); flush(true); }
    // identify: hash any email typed into a newsletter/login/contact form, client-side
    try { Array.prototype.forEach.call(f.querySelectorAll("input"), readField); } catch (err) {}
  }, true);

  // ---- recognize the shopper from any email or phone typed on the site (newsletter popups,
  // account, contact forms), hashed in the browser; the address itself never leaves the page.
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  function hashSend(kind, value, form) {
    if (!window.crypto || !crypto.subtle) return;
    var seen = sstore("_sa_idf") || "";
    var tag = kind + ":" + value.length + ":" + value.slice(-3);
    if (seen.indexOf(tag) >= 0) return;
    sstore("_sa_idf", (seen + "|" + tag).slice(-400));
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)).then(function (buf) {
      var p = { form: form }; p[kind === "email" ? "emailHash" : "phoneHash"] = hex(buf);
      track("identify", p); flush(true);
    });
  }
  function readField(el) {
    if (!el || !el.value || el.type === "password" || el.type === "hidden") return;
    var v = String(el.value).trim(), name = ((el.name || "") + " " + (el.id || "") + " " + (el.autocomplete || "") + " " + (el.type || "")).toLowerCase();
    var where = ((el.form && (el.form.id || el.form.className)) || el.id || el.name || "").toString().slice(0, 60);
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) hashSend("email", v.toLowerCase(), where);
    else if (/tel|phone|mobile|sms/.test(name)) {
      var d = v.replace(/\D/g, ""); if (d.length === 10) d = "1" + d;
      if (d.length >= 10 && d.length <= 15) hashSend("phone", d, where);
    }
  }
  document.addEventListener("change", function (e) { try { if (e.target && e.target.tagName === "INPUT") readField(e.target); } catch (err) {} }, true);
  document.addEventListener("focusout", function (e) { try { if (e.target && e.target.tagName === "INPUT") readField(e.target); } catch (err) {} }, true);

  // ---- engagement, scroll reach, every click (for heat maps), rage/dead clicks, errors, speed
  var engaged = false, visibleSince = document.visibilityState === "visible" ? Date.now() : 0, engagedMs = 0;
  function markEngaged() { if (!engaged) { engaged = true; track("engaged"); } }
  setTimeout(function () { if (document.visibilityState === "visible") markEngaged(); }, 10000);
  // The first real mouse move, touch, wheel or key of the visit (only people do this; bots load the page and sit).
  if (!sess.moved) {
    var moved = function (ev) {
      if (sess.moved || !ev || ev.isTrusted !== true) return;
      sess.moved = true; saveSess(); track("moved", { by: ev ? ev.type : "" });
      ["pointermove", "touchstart", "wheel", "keydown"].forEach(function (t) { window.removeEventListener(t, moved, true); });
    };
    ["pointermove", "touchstart", "wheel", "keydown"].forEach(function (t) { window.addEventListener(t, moved, { capture: true, passive: true }); });
  }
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
  // maskBits keeps the rest of a search query; scrub is the short label on a click.
  function maskBits(t) {
    return String(t || "").replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, function (m) { return m.replace(/[^@.]/g, "*"); }).replace(/\d[\d\s().-]{6,}\d/g, function (m) { return m.replace(/\d/g, "*"); });
  }
  function scrub(t) { return maskBits(t).replace(/\s+/g, " ").trim().slice(0, 60); }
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
      if (el && (/checkout/i.test(txt) || el.name === "checkout")) { tagCart(); cartSent(); props.el = "checkout_button"; track("click", props); flush(true); }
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
  // decides whether recording is on. Checkout and password-setting pages are never recorded.
  // Search, cart and checkout events above are not affected by this skip.
  // window.__sa.recStage says how far the recorder got on this page; it goes out with web_vitals
  // (rs), so missing recordings can be counted by cause: hidden (tab never shown), wait (left before
  // the start moment), net (script still downloading), blocked (no address could load it), off (the
  // server sent the empty recorder), run (recording), slow (low-memory phone, skipped on purpose),
  // team (the team's own visit, not recorded).
  // Keep in step with src/lib/site/record-privacy.ts and the same check in public/rec-core.js.
  var NO_RECORD = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:challenge|checkouts?|orders|account\/(?:reset|activate|invalid_token)|tools|\d+\/(?:checkouts|orders))(?:\/|$)/i;
  if (!NO_RECORD.test(path) && window.MutationObserver && window.fetch && !window.__sa.isInternal) {
    var recStarted = false;
    window.__sa.recStage = "wait";
    // First choice our server's own address; if a blocker or a network fault stops it, the store's
    // own address (through our Cloudflare route), then the Render address.
    var REC_URLS = PLAIN ? (SAME_SITE ? [SUB + "/sv/r.js", RENDER + "/sv/r.js"] : [BASE + "/r.js", (ORIGIN === SUB ? RENDER : SUB) + "/sv/r.js"]) : [ORIGIN + "/rec.js"];
    // Later pages of a visit that is already being recorded start as soon as the page's content is in.
    var again = false; try { again = sessionStorage.getItem("_sa_rs") === "1"; } catch (x) {}
    // Fetch the recorder early (low priority) so starting it doesn't wait on the network.
    try {
      var pl = document.createElement("link"); pl.rel = "preload"; pl.as = "script"; pl.href = REC_URLS[0];
      if ("fetchPriority" in pl) pl.fetchPriority = "low";
      (document.head || document.documentElement).appendChild(pl);
    } catch (x) {}
    var startRec = function () {
      if (recStarted) return; recStarted = true;
      try { sessionStorage.setItem("_sa_rs", "1"); } catch (x) {}
      window.__sa.recStage = "net"; window.__sa.recAt = Math.round(performance.now());
      var i = 0;
      var add = function () {
        var sc = document.createElement("script");
        sc.src = REC_URLS[i++]; sc.async = true;
        sc.onload = function () { if (!window.__sa.recording && !window.__sa.isInternal) window.__sa.recStage = "off"; };
        sc.onerror = function () { if (i < REC_URLS.length) add(); else window.__sa.recStage = "blocked"; };
        (document.head || document.documentElement).appendChild(sc);
      };
      add();
    };
    // Every visitor is recorded, except phones with 2 GB of memory or less, where copying the page
    // would make taps lag.
    var slow = navigator.deviceMemory && navigator.deviceMemory <= 2;
    // When it starts: as soon as the page has painted its main content (the first "largest paint", or
    // 0.8 s after the content arrived, or the load, whichever comes first; on later pages of a recorded
    // visit, as soon as the content arrived), at a moment with no tap or key press in the last 0.25 s,
    // and when the browser is idle (at most 0.3 s more). Copying the page takes one short task, which
    // would only be felt on a tap, so a tap pushes it back a moment. Scrolling runs separately in the
    // browser, so it doesn't wait for that. Bots get an empty recorder from the server.
    var quiet = 0, usable = false, usableAt = 0;
    var ready = function () {
      if (recStarted) return;
      if (document.hidden) { window.__sa.recStage = "hidden"; return; }
      if (slow) { recStarted = true; window.__sa.recStage = "slow"; window.__sa.recSkip = "slow"; return; }
      if (window.requestIdleCallback) requestIdleCallback(startRec, { timeout: 300 }); else setTimeout(startRec, 50);
    };
    // After 4 s of waiting (someone tapping again and again), it starts 300 ms after a tap instead.
    var settle = function () { if (recStarted || !usable) return; clearTimeout(quiet); quiet = setTimeout(ready, 250); };
    var tapped = function () { if (!recStarted) settle(); };
    ["pointerdown", "keydown"].forEach(function (a) { window.addEventListener(a, tapped, { capture: true, passive: true }); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden && !recStarted) { window.__sa.recStage = "wait"; settle(); } });
    var go = function () { if (usable) return; usable = true; usableAt = Date.now(); settle(); };
    if (document.readyState === "complete") go();
    else {
      window.addEventListener("load", go);
      var dcl = function () { setTimeout(go, again ? 0 : 800); };
      if (document.readyState === "interactive") dcl(); else document.addEventListener("DOMContentLoaded", dcl);
      try { new PerformanceObserver(function (l, o) { if (l.getEntries().length) { o.disconnect(); setTimeout(go, 100); } }).observe({ type: "largest-contentful-paint", buffered: true }); } catch (x) {}
    }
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
      vitals.rec = window.__sa && window.__sa.recording ? 1 : 0; // to compare speed with and without recording
      if (window.__sa && window.__sa.recSkip) vitals.skip = window.__sa.recSkip; // "slow": low-memory phone, not recorded
      if (window.__sa && window.__sa.recStage) vitals.rs = window.__sa.recording ? "run" : window.__sa.recStage; // how far the recorder got
      if (window.__sa && window.__sa.recAt != null) vitals.rt = window.__sa.recAt; // ms after the page started loading that the recorder was asked for
      vitals.pt = Math.round(performance.now()); // ms since this page started loading
      track("web_vitals", vitals); flush(true);
    });
  } catch (e) {}

  window.addEventListener("pagehide", function () { flush(true); });
  setTimeout(function () { flush(false); resend(); }, 1500);
})();
