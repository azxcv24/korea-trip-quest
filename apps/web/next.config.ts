import type { NextConfig } from "next";

// The browser only ever talks to this origin; /api is proxied to the FastAPI service, which keeps
// the PWA same-origin (no CORS, one HTTPS certificate, service worker scope covers everything).
const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:8000";

const nextConfig: NextConfig = {
  // `next dev` only serves its dev assets to these extra hosts, e.g. a phone on the LAN:
  // ALLOWED_DEV_ORIGINS=192.168.0.10,my-vm.tailnet.ts.net pnpm dev
  allowedDevOrigins: process.env.ALLOWED_DEV_ORIGINS?.split(",").filter(Boolean),
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // No framing (clickjacking). A full CSP would need nonces for Next's inline scripts.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          // "현재 위치" needs geolocation on this site only; nothing else is used.
          { key: "Permissions-Policy", value: "geolocation=(self), camera=(), microphone=(), payment=()" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
