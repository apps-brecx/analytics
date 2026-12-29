/* "Replay" on a recorded visit (our dashboard, src/lib/site/scenario.ts): sets the store up the way that
   shopper had it just before the step that was clicked, then opens the page they were on.
   Loaded by p.js only for a page opened with #sa_replay=..., never for shoppers.
   1. Put the same lines in the cart, with the same pack choices and discount codes.
   2. Open the same page, at the same place, and point at what they clicked.
   The visit is marked as the team's by p.js, so it is not recorded and not counted. */
(function () {
  "use strict";
  if (window.__saReplay) return;
  window.__saReplay = true;
  var KEY = "_sa_rp", USED = "_sa_rp_cart";
  function get(s, k) { try { return s.getItem(k); } catch (e) { return null; } }
  function put(s, k, v) { try { s.setItem(k, v); } catch (e) {} }
  function unpack(h) {
    try {
      var bin = atob(h.replace(/-/g, "+").replace(/_/g, "/")), a = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
      return JSON.parse(new TextDecoder().decode(a));
    } catch (e) { return null; }
  }
  function num(v) { v = Math.round(Number(v)); return v > 0 && v < 100000 ? v : 0; }
  // Only what a replay needs, checked: the link comes from the address bar.
  function clean(s) {
    if (!s || s.v !== 1) return null;
    var path = String(s.path || "/");
    if (!/^\/(?![\/\\])/.test(path)) path = "/";
    var c = s.click && typeof s.click === "object" ? s.click : null;
    return {
      path: path, w: num(s.w), h: num(s.h), y: num(s.y), label: String(s.label || "").slice(0, 120), cart: String(s.cart || ""),
      click: c ? { sel: typeof c.sel === "string" ? c.sel.slice(0, 400) : "", y: num(c.y) } : null,
      codes: (Array.isArray(s.codes) ? s.codes : []).map(String).slice(0, 5),
      items: (Array.isArray(s.items) ? s.items : []).filter(function (i) { return i && /^\d{5,20}$/.test(String(i.v)) && num(i.q); }).slice(0, 40),
    };
  }

  // ---- the bar at the bottom of the page
  var root = null, msg = null, acts = null;
  function bar(text, busy) {
    if (!document.body) { document.addEventListener("DOMContentLoaded", function () { bar(text, busy); }); return; }
    if (!root) {
      var host = document.createElement("div");
      host.id = "sa-replay-bar";
      host.style.cssText = "all:initial;position:fixed;left:0;right:0;bottom:12px;z-index:2147483647;pointer-events:none";
      root = host.attachShadow({ mode: "open" });
      var st = document.createElement("style");
      st.textContent = ".b{pointer-events:auto;box-sizing:border-box;width:fit-content;max-width:calc(100vw - 24px);margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:8px 12px;border-radius:8px;background:#18181b;color:#fff;font:13px/18px -apple-system,system-ui,'Segoe UI',Roboto,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3)}b{font-weight:600}.m{min-width:0;flex:0 1 auto;overflow-wrap:anywhere}.a{display:flex;gap:8px}button{font:inherit;font-weight:500;height:30px;padding:0 12px;border-radius:6px;border:1px solid #71717a;background:transparent;color:#fff;cursor:pointer;white-space:nowrap}button:hover{background:#3f3f46}";
      var b = document.createElement("div"); b.className = "b"; b.setAttribute("role", "status");
      msg = document.createElement("div"); msg.className = "m";
      acts = document.createElement("div"); acts.className = "a";
      b.appendChild(msg); b.appendChild(acts); root.appendChild(st); root.appendChild(b);
      document.body.appendChild(host);
    }
    msg.textContent = ""; acts.textContent = "";
    var t = document.createElement("b"); t.textContent = busy ? "Setting up the replay" : "Replay"; msg.appendChild(t);
    msg.appendChild(document.createTextNode(" · " + text));
  }
  function button(label, fn) { if (!acts) return; var x = document.createElement("button"); x.type = "button"; x.textContent = label; x.onclick = fn; acts.appendChild(x); }

  function send(url, body) {
    return fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
  }
  function cart() { return fetch("/cart.js", { headers: { accept: "application/json" } }).then(function (r) { return r.json(); }); }

  // ---- 1. the cart
  function setUp(s) {
    bar("Putting their cart together…", true);
    var plain = {}, some = false, special = [], ids = (window.__sa && window.__sa.cartIds) || {}, missing = 0;
    s.items.forEach(function (i) {
      if (i.p || i.sp) { var o = { id: Number(i.v), quantity: num(i.q) }; if (i.p) o.properties = i.p; if (i.sp) o.selling_plan = Number(i.sp); special.push(o); }
      else { plain[i.v] = (plain[i.v] || 0) + num(i.q); some = true; }
    });
    // one line at a time, so a line that is sold out now doesn't stop the rest
    function each(list) { return list.reduce(function (p, o) { return p.then(function () { return send("/cart/add.js", { items: [o] }).catch(function () { missing++; }); }); }, Promise.resolve()); }
    return send("/cart/clear.js", {})
      .then(function () { return some ? send("/cart/update.js", { updates: plain }).catch(function () { return each(Object.keys(plain).map(function (v) { return { id: Number(v), quantity: plain[v] }; })); }) : null; })
      .then(function () { return each(special); })
      // the cart carries our visit id, so a checkout started from here is known to be this replay
      .then(function () { return send("/cart/update.js", { attributes: ids, discount: s.codes.join(",") }); })
      .then(function (c) {
        put(localStorage, USED, "1");
        s.made = { n: c.item_count || 0, missing: missing, bad: (c.discount_codes || []).filter(function (d) { return d.applicable === false; }).map(function (d) { return d.code; }) };
      });
  }
  function start(s) {
    function go() {
      return setUp(s).catch(function () { s.made = { failed: true }; }).then(function () {
        s.ready = 1; put(sessionStorage, KEY, JSON.stringify(s));
        location.replace(s.path);
      });
    }
    // An ordinary window may hold someone's own cart: ask before replacing it.
    cart().catch(function () { return { item_count: 0 }; }).then(function (c) {
      var same = !c.item_count || get(localStorage, USED) === "1";
      if (same) return go();
      bar("This browser already has a cart (" + c.item_count + (c.item_count === 1 ? " item" : " items") + "). Use an incognito window to keep it, or replace it with the shopper's.", false);
      button("Replace cart", go);
      button("Cancel", function () { try { sessionStorage.removeItem(KEY); } catch (e) {} document.getElementById("sa-replay-bar").remove(); });
    });
  }

  // ---- 2. the page
  function seen(el) { var r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; try { var c = getComputedStyle(el); return c.visibility !== "hidden" && c.display !== "none"; } catch (e) { return true; } }
  function point(el) {
    var ring = document.createElement("div");
    ring.style.cssText = "all:initial;position:fixed;z-index:2147483646;pointer-events:none;box-sizing:border-box;border:3px solid #2563eb;border-radius:8px;box-shadow:0 0 0 4px rgba(37,99,235,.3)";
    document.body.appendChild(ring);
    var end = Date.now() + 8000;
    (function follow() {
      if (Date.now() > end || !el.isConnected) { ring.remove(); return; }
      var r = el.getBoundingClientRect();
      ring.style.left = r.left - 6 + "px"; ring.style.top = r.top - 6 + "px"; ring.style.width = r.width + 12 + "px"; ring.style.height = r.height + 12 + "px";
      requestAnimationFrame(follow);
    })();
  }
  function words(s, spot) {
    var m = s.made || {}, out = [s.label];
    if (m.failed) out.push("their cart could not be set up");
    else if (s.cart === "unknown") out.push("their cart isn't known, so it is empty here");
    else out.push(m.n ? m.n + (m.n === 1 ? " item" : " items") + " in the cart" : "empty cart");
    if (m.missing) out.push(m.missing + (m.missing === 1 ? " line" : " lines") + " can't be added any more");
    if (m.bad && m.bad.length) out.push("code " + m.bad.join(", ") + " doesn't apply");
    if (spot) out.push(spot);
    return out.join(" · ");
  }
  function show(s) {
    function draw(spot) {
      bar(words(s, spot), false);
      if (s.w && s.w < 600 && innerWidth > s.w + 60) button("Phone size", function () { window.open(location.href, "_blank", "popup,width=" + s.w + ",height=" + Math.min(s.h || 800, screen.availHeight - 80)); });
      button("Close", function () { document.getElementById("sa-replay-bar").remove(); root = null; try { sessionStorage.removeItem(KEY); } catch (e) {} });
    }
    draw("");
    if (s.shown) return; // a later page of the same replay: only the bar
    s.shown = 1; put(sessionStorage, KEY, JSON.stringify(s));
    // a window opened by the helper at phone size includes its frame: give the page the shopper's width
    if (s.w && s.w < 600 && innerWidth !== s.w && outerWidth < 700) { try { window.resizeBy(s.w - innerWidth, 0); } catch (e) {} }
    var until = Date.now() + 8000, moved = false;
    ["wheel", "touchstart", "keydown", "pointerdown"].forEach(function (t) { window.addEventListener(t, function () { moved = true; }, { passive: true, capture: true }); });
    (function look() {
      if (moved) return;
      var el = null;
      if (s.click && s.click.sel) { try { el = document.querySelector(s.click.sel); } catch (e) {} }
      if (el && seen(el)) {
        if (s.y) window.scrollTo(0, s.y);
        var r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: "center" });
        point(el); draw("the blue frame is what they clicked");
        return;
      }
      if (s.y && Math.abs(scrollY - s.y) > 4) window.scrollTo(0, s.y);
      if (Date.now() < until) { setTimeout(look, 400); return; }
      if (s.click && s.click.sel) draw("what they clicked isn't showing on this page yet");
    })();
  }

  // Another replay link of the same page pasted into this tab only changes the part after the "#": load it.
  window.addEventListener("hashchange", function () { if (/^#sa_replay=/.test(location.hash)) location.reload(); });

  var m = /^#sa_replay=([\w-]+)$/.exec(location.hash || "");
  if (m) {
    var s = clean(unpack(m[1]));
    try { history.replaceState(history.state, "", location.pathname + location.search); } catch (e) {}
    if (!s) { try { sessionStorage.removeItem(KEY); } catch (e) {} bar("This replay link is not complete. Copy it again from the recording.", false); return; }
    start(s);
    return;
  }
  var kept = null;
  try { kept = JSON.parse(get(sessionStorage, KEY) || "null"); } catch (e) {}
  if (kept && kept.ready) show(kept);
})();
