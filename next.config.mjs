/** @type {import('next').NextConfig} */
const nextConfig = {
  // src/instrumentation.ts starts the live sync when the server boots.
  // staleTimes.dynamic 0: the browser never reuses a page it drew earlier (Next keeps them 30 s by default), so a page
  // opened again from the menu right after a filter change shows the new filters, not the ones it was first drawn with.
  experimental: { instrumentationHook: true, staleTimes: { dynamic: 0 } },
  // Plain paths for the storefront script, so filter lists don't match them. Our Cloudflare
  // worker on syruvia.com/sv/* forwards here unchanged; t.syruvia.com/sv/* and the Render
  // address are the fallbacks.
  async rewrites() {
    return [
      { source: "/sv/l.js", destination: "/p.js" },
      { source: "/sv/e", destination: "/api/collect" },
      { source: "/sv/r.js", destination: "/rec.js" },
      { source: "/sv/re", destination: "/api/rec" },
    ];
  },
};

export default nextConfig;
