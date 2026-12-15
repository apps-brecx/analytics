/* Syruvia Analytics session recorder. Served by /rec.js right after rrweb's record build.
   Typed text is masked in the browser, so it never reaches our server. Account and checkout
   pages never load this file (see p.js). */
(function () {
  "use strict";
  var sa = window.__sa, lib = window.rrwebRecord, rec = lib && (lib.record || lib);
  if (!sa || typeof rec !== "function" || sa.recording) return;
  sa.recording = true;

  var EP = sa.recUrl || sa.origin + "/api/rec", page = sa.page || 1, seq = 0, buf = [], sent = 0, started = Date.now(), stopFn = null, done = false;
  var MAX_BYTES = 4000000, MAX_MS = 30 * 60000, BEACON_MAX = 60000;

  // Emails and long numbers (phones, cards, order numbers) are starred out wherever they appear in page text.
  // Elements that show a shopper's name (the theme's account initial, greetings) are starred out completely.
  var NAMES = ".customer-initial,[class*=customer-name],[class*=customerName],[class*=greeting],[data-sa-mask],.sa-mask";
  function maskText(t, el) {
    try { if (el && el.closest && el.closest(NAMES)) return String(t).replace(/\S/g, "*"); } catch (e) {}
    return mask(t);
  }
  function mask(t) {
    return String(t).replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, function (m) { return m.replace(/[^@.]/g, "*"); })
      .replace(/\d[\d\s().-]{6,}\d/g, function (m) { return m.replace(/\d/g, "*"); });
  }
  function url(gz, n, ts) {
    return EP + "?s=" + sa.sid() + "&v=" + sa.vid + "&p=" + page + "&n=" + n + "&gz=" + gz + "&w=" + innerWidth + "&h=" + innerHeight + "&t=" + ts + "&path=" + encodeURIComponent(location.pathname.slice(0, 300));
  }
  function post(u, body, size) {
    sent += size;
    try { fetch(u, { method: "POST", body: body, mode: "no-cors", credentials: "omit", keepalive: size < BEACON_MAX }).catch(function () {}); } catch (e) {}
  }
  function send(closing) {
    if (!buf.length) return;
    var events = buf; buf = [];
    var n = seq++, ts = events[0].timestamp, json;
    try { json = JSON.stringify(events); } catch (e) { return; }
    if (closing && json.length < BEACON_MAX && navigator.sendBeacon) {
      // the page is going away: no time to compress, the server compresses instead
      if (navigator.sendBeacon(url(0, n, ts), new Blob([json], { type: "text/plain" }))) { sent += json.length / 8; return; }
    }
    if (window.CompressionStream) {
      try {
        new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).blob()
          .then(function (b) { post(url(1, n, ts), b, b.size); })
          .catch(function () { post(url(0, n, ts), new Blob([json], { type: "text/plain" }), json.length / 8); });
        return;
      } catch (e) {}
    }
    post(url(0, n, ts), new Blob([json], { type: "text/plain" }), json.length / 8);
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
        maskAllInputs: false,
        maskInputOptions: { password: true, email: true, tel: true, text: true, textarea: true, number: true, url: true, date: true, "datetime-local": true, month: true, week: true, time: true, color: true, search: false, range: false, select: false },
        maskTextSelector: "*",
        maskTextFn: maskText,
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
    } catch (e) { done = true; }
  }
  // copy the page when the browser has nothing else to do
  if (window.requestIdleCallback) requestIdleCallback(begin, { timeout: 3000 }); else setTimeout(begin, 0);

  var timer = setInterval(function () {
    if (done) { clearInterval(timer); return; }
    send(false);
    if (sent > MAX_BYTES || Date.now() - started > MAX_MS) stop();
  }, 10000); // every 10 seconds; leaving the page sends the rest at once
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") send(true); });
  window.addEventListener("pagehide", function () { send(true); });
})();
