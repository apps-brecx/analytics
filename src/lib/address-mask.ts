// Clean addresses. The dates, comparison, model and lookback are part of every page's address as far as the dashboard is
// concerned (links, the page's own refresh, the back button and two tabs on different dates all rely on that), but the
// address bar doesn't show them: "/orders", not "/orders?range=custom&from=...".
//
// How: a small script that runs before anything else (MASK_SCRIPT, in the root layout) stands between Next.js and the
// browser's history. Each history entry is stored under its clean address, with the full one kept in the entry's state
// (history.state.__saFull). When the browser goes back to an entry, the full address is put back just before Next.js
// reads it, then hidden again.
//  - Links with dates in them (old bookmarks, shared links, "open in new tab") still open on those dates; the dates then
//    leave the address bar.
//  - A reload asks the server for the clean address, which answers with the dates picked last (the sa_d_ cookie). If this
//    tab was on other dates (another tab picked newer ones), the script asks again with this tab's own before anything shows.
//
// In browser code, read the address through fullSearch() / fullAddress(), never location.search: that one has no dates.

/** The header filters: in every link and remembered per person, never shown in the address bar. */
export const HEADER_KEYS = ["range", "from", "to", "compare", "cfrom", "cto", "model", "window"];

/** history.state key holding the entry's full address (path, query, hash). */
export const FULL = "__saFull";

/** The page's address with its dates, comparison, model and lookback, as path + query (no hash). */
export function fullAddress(): string {
  const full = (window.history.state as Record<string, unknown> | null)?.[FULL];
  // The address bar itself has them for a moment while a page opens or the browser steps back.
  if (typeof full !== "string" || HEADER_KEYS.some((k) => new URLSearchParams(window.location.search).has(k))) return window.location.pathname + window.location.search;
  return full.split("#")[0];
}
export function fullSearch(): string {
  const a = fullAddress(), i = a.indexOf("?");
  return i < 0 ? "" : a.slice(i);
}

/** The settings missing from an address, filled in from what the page was drawn with; null when it already has them all. */
export function withHeader(sp: URLSearchParams, headerQs: string): URLSearchParams | null {
  const h = new URLSearchParams(headerQs), out = new URLSearchParams(sp);
  let added = false;
  const take = (keys: string[]) => { for (const k of keys) { const v = h.get(k); if (v) { out.set(k, v); added = true; } } };
  // Range and comparison belong together, like in getFilters: a comparison without a range is left for the server to read.
  if (!sp.has("range") && !sp.has("compare")) take(["range", "from", "to", "compare", "cfrom", "cto"]);
  for (const k of ["model", "window"]) if (!sp.has(k)) take([k]);
  return added ? out : null;
}

/** `saved`: the remembered settings the server draws a clean address with (savedDates), as a query string. */
export const maskScript = (saved: string) => `(${MASK})(${JSON.stringify(HEADER_KEYS)},${JSON.stringify(FULL)},${JSON.stringify(saved).replace(/</g, "\\u003c")});`;

// Plain browser JavaScript, kept as text so the build can't rewrite it into something that needs helpers. Tested in address-mask.test.ts.
const MASK = `function(KEYS, FULL, SAVED) {
  var H = history, L = location, push = H.pushState, replace = H.replaceState;
  // Pages without the dashboard's frame keep their address as it is (shared reports have their own ?range=).
  function off(path) { return /^\\/(r|signin|oauth)(\\/|$)/.test(path); }
  function key(part) { return part.split("=")[0]; }
  function parts(search, dates) { return search.slice(1).split("&").filter(function(p) { return p && (KEYS.indexOf(key(p)) >= 0) === dates; }); }
  function join(path, list, hash) { return path + (list.length ? "?" + list.join("&") : "") + hash; }
  function text(u) { return u.pathname + u.search + u.hash; }
  function clean(u) { return join(u.pathname, parts(u.search, false), u.hash); }
  function own(st) { return st && typeof st[FULL] === "string" ? st[FULL] : null; }

  function wrap(isPush) {
    var real = isPush ? push : replace;
    return function(data, title, url) {
      var st, to, use = real;
      try {
        st = Object.assign({}, data);
        var was = own(H.state);
        if (url == null) { // same address, new state
          if (was) st[FULL] = was;
          return real.call(H, st, title);
        }
        to = new URL(url, L.href);
        var dated = to.origin === L.origin && !off(to.pathname) && parts(to.search, true).length > 0;
        // Code that edits the address it sees (the clean one) and hands the entry's state back keeps the entry's dates.
        if (!dated && !isPush && own(data) && to.pathname === L.pathname && !off(to.pathname)) {
          var kept = parts(new URL(own(data), L.origin).search, true);
          if (kept.length) { to = new URL(join(to.pathname, kept.concat(parts(to.search, false)), to.hash), L.origin); dated = true; }
        }
        if (dated) {
          st[FULL] = text(to);
          if (isPush && was === st[FULL]) use = replace; // the page you are on: no second step in the history, like any link to itself
          to = clean(to);
        } else { delete st[FULL]; to = url; }
      } catch (e) { return real.call(H, data, title, url); }
      return use.call(H, st, title, to);
    };
  }
  H.pushState = wrap(true);
  H.replaceState = wrap(false);

  // Back, forward, or a page the browser kept: Next.js reads the address bar, so it gets the full address for that moment.
  function show() {
    var st = H.state, full = own(st);
    if (!full || full === L.pathname + L.search + L.hash) return;
    replace.call(H, st, "", full);
    setTimeout(function() {
      var now = H.state;
      if (own(now) === full && L.pathname + L.search + L.hash === full) replace.call(H, now, "", clean(new URL(full, L.origin)));
    }, 0);
  }
  addEventListener("popstate", show, true);
  addEventListener("pageshow", function(e) { if (e.persisted) show(); }, true);

  // A reload of a tab that was on other dates than the ones picked last.
  function norm(list) {
    var o = { range: "30d", compare: "previous_period", model: "house", window: "30" };
    list.forEach(function(p) { o[key(p)] = p.slice(key(p).length + 1); });
    return [o.range, o.range === "custom" ? o.from + "," + o.to : "", o.compare, o.compare === "custom" ? o.cfrom + "," + o.cto : "", o.model, o.window].join("|");
  }
  var mine = own(H.state);
  if (mine && !off(L.pathname) && !parts(L.search, true).length) {
    var m = parts(new URL(mine, L.origin).search, true);
    // Hand-picked comparison dates are only used as picked when the address spells them out (see getFilters).
    if (m.length && (norm(m) !== norm(parts("?" + SAVED, true)) || m.indexOf("compare=custom") >= 0)) {
      replace.call(H, H.state, "", mine);
      L.reload();
    }
  }
}`;
