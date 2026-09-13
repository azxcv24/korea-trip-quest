import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Korea Trip Quest",
    short_name: "Trip Quest",
    description: "이동수단 제약을 건 국내 여행 플래너 — 백업 경로와 현장 재계획",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    lang: "ko",
    background_color: "#fafafa",
    theme_color: "#2563eb",
    categories: ["travel", "navigation"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
