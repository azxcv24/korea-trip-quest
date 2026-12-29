import type { NextConfig } from "next";

// A fully static site (GitHub Pages): planning runs in the browser and each traveller's own API
// keys go straight from their browser to the providers, so there is no server at all.
//
// NEXT_PUBLIC_BASE_PATH serves the site from a sub-path, e.g. "/korea-trip-quest" for a GitHub
// Pages project site (https://<user>.github.io/korea-trip-quest/). Leave it empty for a root domain.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  output: "export",
  basePath: basePath || undefined,
  // /new → /new/index.html: plain static hosts serve folders without extra configuration
  trailingSlash: true,
  // `next dev` only serves its dev assets to these extra hosts, e.g. a phone on the LAN:
  // ALLOWED_DEV_ORIGINS=192.168.0.10,my-vm.tailnet.ts.net pnpm dev
  allowedDevOrigins: process.env.ALLOWED_DEV_ORIGINS?.split(",").filter(Boolean),
};

export default nextConfig;
