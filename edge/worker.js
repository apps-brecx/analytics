// Cloudflare Worker for syruvia.com/sv/* and www.syruvia.com/sv/*.
//
// Serves our storefront script and takes its events on the store's own site, then hands them to
// our server on Render. Because the reply comes from syruvia.com itself, Safari and iPhone browsers
// keep our server-set visitor cookie for up to 400 days (instead of 7), and blockers can't block it
// without blocking the store. Nothing outside these four paths is touched.
//
// Variable (optional): ORIGIN = our server, default https://t.syruvia.com
// Route failure mode: "fail open". If the worker can't run, the request goes on to Shopify, which
// answers 404, and the script falls back to t.syruvia.com.

const PATHS = new Set(["/sv/l.js", "/sv/e", "/sv/r.js", "/sv/re"]);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!PATHS.has(url.pathname)) return fetch(req);

    const target = new URL(url.pathname + url.search, (env && env.ORIGIN) || "https://t.syruvia.com");
    const headers = new Headers();
    for (const h of ["content-type", "content-encoding", "user-agent", "origin", "referer", "accept", "accept-language"]) {
      const v = req.headers.get(h);
      if (v) headers.set(h, v);
    }
    // Only our own cookies go to our server; Shopify's and everyone else's stay behind.
    const ours = (req.headers.get("cookie") || "").split(/;\s*/).filter((c) => c.startsWith("_sa_")).join("; ");
    if (ours) headers.set("cookie", ours);
    // The shopper's country (our server would otherwise see the worker's location).
    if (req.cf && req.cf.country) headers.set("x-sa-country", req.cf.country);
    // Town, region and internet provider, as Cloudflare reads them from the address (outside Europe the server keeps them).
    for (const [h, v] of [["x-sa-city", req.cf && req.cf.city], ["x-sa-region", req.cf && req.cf.region], ["x-sa-network", req.cf && req.cf.asOrganization]]) {
      if (v) headers.set(h, encodeURIComponent(v));
    }

    // The shopper's own address, or our server would only see this worker's. It keeps a keyed hash, never the address.
    const ip = req.headers.get("cf-connecting-ip");
    if (ip) headers.set("x-sa-ip", ip);

    // The main script is the same for everyone: cache it at the edge for 5 minutes. The recorder
    // depends on the visitor (empty for bots), so it is never cached.
    const cacheable = url.pathname === "/sv/l.js";
    try {
      const res = await fetch(target, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
        redirect: "manual",
        cf: cacheable ? { cacheTtl: 300, cacheEverything: true } : { cacheTtl: 0 },
      });
      const out = new Response(res.body, res);
      if (!url.pathname.endsWith(".js")) out.headers.set("cache-control", "no-store");
      return out;
    } catch (e) {
      // Let the browser fall back to t.syruvia.com.
      return new Response("unavailable", { status: 502, headers: { "cache-control": "no-store" } });
    }
  },
};
