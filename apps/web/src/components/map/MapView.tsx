"use client";

import dynamic from "next/dynamic";

import type { MapViewProps } from "./types";

const KAKAO_KEY = process.env.NEXT_PUBLIC_KAKAO_MAP_KEY;

function MapPlaceholder() {
  return <div className="size-full animate-pulse bg-zinc-200 dark:bg-zinc-800" />;
}

const KakaoMap = dynamic(() => import("./KakaoMap"), {
  ssr: false,
  loading: () => <MapPlaceholder />,
});
const MapLibreMap = dynamic(() => import("./MapLibreMap"), {
  ssr: false,
  loading: () => <MapPlaceholder />,
});

/** OpenStreetMap vector tiles (MapLibre) by default; Kakao Maps when its JavaScript key is set. */
export function MapView(props: MapViewProps) {
  return KAKAO_KEY ? <KakaoMap {...props} appKey={KAKAO_KEY} /> : <MapLibreMap {...props} />;
}
