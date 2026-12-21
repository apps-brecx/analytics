/* Syruvia Analytics session recorder. Served by /rec.js right after rrweb's record build.
   Typed text is starred out in the browser before upload. A search box keeps the words that
   were searched. Emails and long numbers are starred in every field and in on-screen text.
   Account and checkout pages are not recorded (p.js also refuses to load this file there). */
(function () {
  "use strict";
  var sa = window.__sa, lib = window.rrwebRecord, rec = lib && (lib.record || lib);
  if (!sa || typeof rec !== "function" || sa.recording) return;
  // Keep in step with src/lib/site/record-privacy.ts and the NO_RECORD check in public/p.js.
  var NO_RECORD = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:challenge|checkouts?|orders|account|tools|\d+\/(?:checkouts|orders|account))(?:\/|$)/i;
  if (NO_RECORD.test(location.pathname || "")) return;
  sa.recording = true;

  var EP = sa.recUrl || sa.origin + "/api/rec", page = sa.page || 1, seq = 0, buf = [], sent = 0, started = Date.now(), stopFn = null, done = false;
  var MAX_BYTES = 4000000, MAX_MS = 30 * 60000, BEACON_MAX = 60000;

  // Card numbers are the only text hidden: any run of 13-19 digits that passes the card checksum.
  function luhn(d) {
    var s = 0, alt = false;
    for (var i = d.length - 1; i >= 0; i--) { var n = +d.charAt(i); if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; }
    return s % 10 === 0;
  }
  function cards(t) {
    return String(t).replace(/\d(?:[ -]?\d){12,18}/g, function (m) { var d = m.replace(/\D/g, ""); return luhn(d) ? m.replace(/\d/g, "*") : m; });
  }
  // Fields that ask for card details or a password are hidden whatever is typed in them.
  var SECRET = /card|cc-?num|cvv|cvc|csc|security.?code|expir/i;
  // Emails and long numbers (phones, card-length runs) become stars. Other words stay.
  function hideSensitive(t) {
    return String(t == null ? "" : t)
      .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, function (m) { return m.replace(/[^@.]/g, "*"); })
      .replace(/\d[\d\s().-]{6,}\d/g, function (m) { return m.replace(/\d/g, "*"); });
  }
  function isSearch(el) {
    if (!el) return false;
    var type = String(el.type || "").toLowerCase();
    var name = String(el.name || (el.getAttribute && el.getAttribute("name")) || "").toLowerCase();
    var role = "";
    try { role = String((el.getAttribute && el.getAttribute("role")) || "").toLowerCase(); } catch (e) {}
    return type === "search" || name === "q" || name === "search" || role === "searchbox";
  }
  // rrweb calls this for every masked field. Search keeps the query (still scrubbed). Selects,
  // checks and buttons keep their labels so the recording can still show what was chosen or tapped.
  // Everything else the shopper typed is replaced with stars.
  function maskInput(text, el) {
    var raw = text == null ? "" : String(text);
    try {
      var ac = (el && el.getAttribute && el.getAttribute("autocomplete")) || "";
      var type = el ? String(el.type || "").toLowerCase() : "";
      var tag = el && el.tagName ? String(el.tagName).toLowerCase() : "";
      var hint = ((el && (el.name || "")) + " " + (el && (el.id || "")) + " " + (el && el.getAttribute ? (el.getAttribute("placeholder") || "") : ""));
      if (el && (type === "password" || (el.hasAttribute && el.hasAttribute("data-rr-is-password")) || /^cc-/.test(ac) || SECRET.test(hint)))
        return raw.replace(/./g, "*");
      if (tag === "select" || /^(checkbox|radio|button|submit|reset|image|file|range|color)$/.test(type)) return cards(hideSensitive(raw));
      if (isSearch(el)) return cards(hideSensitive(raw));
    } catch (e) {}
    return raw.replace(/./g, "*");
  }
  function url(gz, n, ts) {
    return EP + "?s=" + sa.sid() + "&v=" + sa.vid + "&p=" + page + "&n=" + n + "&gz=" + gz + "&w=" + innerWidth + "&h=" + innerHeight + "&t=" + ts + "&path=" + encodeURIComponent(location.pathname.slice(0, 300));
  }
  function post(u, body, size, again, plain, lost) {
    if (!again && !plain) sent += size;
    // "keepalive" lets an upload finish after the shopper moves on, but the browser allows only 64 KB of
    // such uploads at once, shared with the store's own tracking. A page copy of 40-60 KB often went over
    // and was refused on the spot, so the page had no video. A refused upload is sent again without it.
    var ka = !plain && size < BEACON_MAX;
    function failed() {
      if (ka) return post(u, body, size, again, true, lost);
      // first address blocked or down: switch to the second one for the rest of the page
      if (again || !sa.recUrl2 || u.indexOf(EP) !== 0 || EP === sa.recUrl2) { if (lost) lost(); return; }
      var rest = u.slice(EP.length); EP = sa.recUrl2; post(EP + rest, body, size, true, false, lost);
    }
    try { fetch(u, { method: "POST", body: body, mode: "no-cors", credentials: "omit", keepalive: ka }).catch(failed); } catch (e) { failed(); }
  }
  // The first picture of the page is what every later change is drawn on: without it the page has no
  // video. If every way of sending it failed, take a fresh one and send that (at most twice a page).
  var resnaps = 0;
  function resnap() {
    if (done || resnaps >= 2 || typeof rec.takeFullSnapshot !== "function") return;
    resnaps++;
    setTimeout(function () { try { if (!done) rec.takeFullSnapshot(true); } catch (e) {} }, 1500);
  }
  function send(closing) {
    if (!buf.length) return;
    var events = buf; buf = [];
    var n = seq++, ts = events[0].timestamp, json, snap = null;
    for (var i = 0; i < events.length; i++) if (events[i].type === 2) { snap = resnap; break; }
    try { json = JSON.stringify(events); } catch (e) { if (snap) snap(); return; }
    if (closing && json.length < BEACON_MAX && navigator.sendBeacon) {
      // the page is going away: no time to compress, the server compresses instead
      if (navigator.sendBeacon(url(0, n, ts), new Blob([json], { type: "text/plain" }))) { sent += json.length / 8; return; }
    }
    if (window.CompressionStream) {
      try {
        new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).blob()
          .then(function (b) { post(url(1, n, ts), b, b.size, false, false, snap); })
          .catch(function () { post(url(0, n, ts), new Blob([json], { type: "text/plain" }), json.length / 8, false, false, snap); });
        return;
      } catch (e) {}
    }
    post(url(0, n, ts), new Blob([json], { type: "text/plain" }), json.length / 8, false, false, snap);
  }
  function stop() { if (done) return; done = true; try { if (stopFn) stopFn(); } catch (e) {} send(false); }

  var touch = !!(window.matchMedia && matchMedia("(pointer: coarse)").matches); // phones have no mouse to follow
  function begin() {
    if (done || stopFn) return;
    try {
      stopFn = rec({
        emit: function (ev) {
          if (done) return;
          buf.push(ev);
          if (ev.type === 2) setTimeout(function () { send(false); }, 0); // ship the page snapshot straight away
          else if (buf.length >= 600) send(false);
        },
        // true: rrweb sends every input, textarea and select through maskInput. Search is the
        // exception inside maskInput; leaving this false recorded typed text in the clear.
        maskAllInputs: true,
        maskInputFn: maskInput,
        maskTextSelector: "*",
        maskTextFn: function (t) { return cards(hideSensitive(t)); },
        blockSelector: "[data-sa-block],.sa-block",
        slimDOMOptions: "all",
        inlineStylesheet: false,
        inlineImages: false,
        collectFonts: false,
        recordCanvas: false,
        recordCrossOriginIframes: false,
        recordAfter: "DOMContentLoaded",
        sampling: { mousemove: touch ? false : 120, scroll: 150, media: 800, input: "last" },
      });
    } catch (e) { done = true; sa.recording = false; sa.recStage = "error"; }
  }
  // copy the page when the browser has nothing else to do (p.js already waited for a quiet moment)
  if (window.requestIdleCallback) requestIdleCallback(begin, { timeout: 300 }); else setTimeout(begin, 0);

  var timer = setInterval(function () {
    if (done) { clearInterval(timer); return; }
    send(false);
    if (sent > MAX_BYTES || Date.now() - started > MAX_MS) stop();
  }, 10000); // every 10 seconds; leaving the page sends the rest at once
  // Going to checkout: send what is waiting right away, while the page is still here. Uploads started
  // as the page unloads were sometimes lost, so videos missed the last seconds before checkout.
  var GO_CHECKOUT = /check ?out|buy (it )?now|shopify-payment-button|express/i;
  function toCheckout(el) {
    for (var i = 0; el && i < 6; i++, el = el.parentElement) {
      var tag = el.tagName;
      if (tag !== "BUTTON" && tag !== "A" && tag !== "INPUT" && tag !== "FORM" && !(el.className && /shopify-payment-button/.test(String(el.className)))) continue;
      var href = (el.getAttribute && (el.getAttribute("href") || el.getAttribute("action"))) || "";
      if (/\/checkouts?(\/|$|\?)/.test(href)) return true;
      var words = ((el.name || "") + " " + (el.id || "") + " " + String(el.className || "") + " " + (tag === "INPUT" ? el.value || "" : (el.textContent || "").slice(0, 40))).toLowerCase();
      if (GO_CHECKOUT.test(words)) return true;
    }
    return false;
  }
  function checkoutFlush(e) { try { if (!done && toCheckout(e.target)) setTimeout(function () { send(true); }, 0); } catch (x) {} }
  document.addEventListener("click", checkoutFlush, true);
  document.addEventListener("submit", checkoutFlush, true);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") send(true); });
  window.addEventListener("pagehide", function () { send(true); });
})();
