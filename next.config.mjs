/** @type {import('next').NextConfig} */
const nextConfig = {
  // src/instrumentation.ts starts the live sync when the server boots.
  experimental: { instrumentationHook: true },
};

export default nextConfig;
