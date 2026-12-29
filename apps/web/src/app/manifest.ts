import type { MetadataRoute } from "next";

import { BASE_PATH } from "@/lib/paths";

// Static export: the manifest is generated at build time.
export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Korea Trip Quest",
    short_name: "Trip Quest",
    description: "이동수단 제약을 건 국내 여행 플래너 — 백업 경로와 현장 재계획",
    start_url: `${BASE_PATH}/`,
    scope: `${BASE_PATH}/`,
    display: "standalone",
    orientation: "any",
    lang: "ko",
    background_color: "#fafafa",
    theme_color: "#2563eb",
    categories: ["travel", "navigation"],
    icons: [
      { src: `${BASE_PATH}/icons/icon-192.png`, sizes: "192x192", type: "image/png" },
      { src: `${BASE_PATH}/icons/icon-512.png`, sizes: "512x512", type: "image/png" },
      { src: `${BASE_PATH}/icons/maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
