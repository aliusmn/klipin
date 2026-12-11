import type { NextConfig } from "next";

const API_URL = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  // In production put a reverse proxy (see deploy/Caddyfile) in front so /api goes straight to Fastify.
  // In development, Next proxies /api/* to the API server so cookies stay same-origin.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  // next dev only serves its dev resources (HMR, chunks) to localhost unless the host is listed here, so a dev
  // HTTPS tunnel set as PUBLIC_URL (docs/dev-tunnel.md) needs to be allowed. Ignored by production builds.
  allowedDevOrigins: process.env.PUBLIC_URL ? [new URL(process.env.PUBLIC_URL).hostname] : [],
  output: "standalone",
};

export default nextConfig;
