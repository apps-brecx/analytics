/** @type {import('next').NextConfig} */
const nextConfig = {
  // src/instrumentation.ts starts the live sync when the server boots.
  experimental: { instrumentationHook: true },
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
