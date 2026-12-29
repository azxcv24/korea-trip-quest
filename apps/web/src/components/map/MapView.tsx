"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";

import { useSettings } from "@/lib/settings";

import type { MapViewProps } from "./types";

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

/**
 * OpenStreetMap vector tiles (MapLibre, works offline with the bundled Korea map) by default; Kakao
 * Maps when the traveller set a Kakao JavaScript key and chose it. If Kakao cannot load (offline,
 * the site address not registered for the key) the OpenStreetMap map takes over.
 */
export function MapView(props: MapViewProps) {
  const { kakaoJsKey, kakaoMap } = useSettings();
  const [kakaoFailed, setKakaoFailed] = useState(false);
  const onKakaoError = useCallback(() => setKakaoFailed(true), []);
  if (kakaoMap && kakaoJsKey && !kakaoFailed) return <KakaoMap {...props} appKey={kakaoJsKey} onError={onKakaoError} />;
  return <MapLibreMap {...props} />;
}
