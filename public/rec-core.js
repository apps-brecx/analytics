/* Syruvia Analytics session recorder. Served by /rec.js right after rrweb's record build.
   Everything shoppers see and type is recorded except card numbers (and passwords), which are
   starred out in the browser so they never reach our server. Checkout is Shopify's own page and
   can't load this file. */
(function () {
  "use strict";
  var sa = window.__sa, lib = window.rrwebRecord, rec = lib && (lib.record || lib);
  if (!sa || typeof rec !== "function" || sa.recording) return;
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
  function maskInput(text, el) {
    try {
      var ac = (el && el.getAttribute && el.getAttribute("autocomplete")) || "";
      if (el && (el.type === "password" || el.hasAttribute("data-rr-is-password") || /^cc-/.test(ac) || SECRET.test((el.name || "") + " " + (el.id || "") + " " + (el.getAttribute("placeholder") || ""))))
        return String(text).replace(/./g, "*");
    } catch (e) {}
    return cards(text);
  }
  function url(gz, n, ts) {
    return EP + "?s=" + sa.sid() + "&v=" + sa.vid + "&p=" + page + "&n=" + n + "&gz=" + gz + "&w=" + innerWidth + "&h=" + innerHeight + "&t=" + ts + "&path=" + encodeURIComponent(location.pathname.slice(0, 300));
  }
  function post(u, body, size, again) {
    if (!again) sent += size;
    try {
      fetch(u, { method: "POST", body: body, mode: "no-cors", credentials: "omit", keepalive: size < BEACON_MAX }).catch(function () {
        // first address blocked or down: switch to the second one for the rest of the page
        if (again || !sa.recUrl2 || u.indexOf(EP) !== 0 || EP === sa.recUrl2) return;
        var rest = u.slice(EP.length); EP = sa.recUrl2; post(EP + rest, body, size, true);
      });
    } catch (e) {}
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
        // every field goes through maskInput, which only hides passwords and card details
        maskInputOptions: { input: true, textarea: true, password: true },
        maskInputFn: maskInput,
        maskTextSelector: "*",
        maskTextFn: function (t) { return cards(t); },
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
  if (window.requestIdleCallback) requestIdleCallback(begin, { timeout: 1000 }); else setTimeout(begin, 0);

  var timer = setInterval(function () {
    if (done) { clearInterval(timer); return; }
    send(false);
    if (sent > MAX_BYTES || Date.now() - started > MAX_MS) stop();
  }, 10000); // every 10 seconds; leaving the page sends the rest at once
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") send(true); });
  window.addEventListener("pagehide", function () { send(true); });
})();
