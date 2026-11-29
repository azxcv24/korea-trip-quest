"use client";

import { useEffect, useRef, useState } from "react";

import { markerHtml } from "./markers";
import type { MapViewProps } from "./types";

let sdk: Promise<void> | null = null;

function loadSdk(appKey: string): Promise<void> {
  sdk ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(appKey)}&autoload=false`;
    script.async = true;
    script.onload = () => kakao.maps.load(() => resolve());
    script.onerror = () => {
      sdk = null;
      reject(new Error("카카오 지도를 불러오지 못했어요"));
    };
    document.head.appendChild(script);
  });
  return sdk;
}

export default function KakaoMap({
  lines,
  markers,
  interactive = true,
  appKey,
}: MapViewProps & { appKey: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<kakao.maps.Map | null>(null);
  // Same framing rule as MapLibreMap: once the traveller moves the map, route updates don't refit.
  const touchedRef = useRef(false);
  const frameRef = useRef("");
  const [error, setError] = useState<string | null>(null);
  const boundsRef = useRef<kakao.maps.LatLngBounds | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadSdk(appKey).then(
      () => {
        if (cancelled || !container.current) return;
        const center = new kakao.maps.LatLng(36.4, 127.9);
        setMap(new kakao.maps.Map(container.current, { center, level: 13 }));
      },
      (e: Error) => {
        if (!cancelled) setError(e.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [appKey]);

  useEffect(() => {
    if (!map) return;
    map.setDraggable(interactive);
    map.setZoomable(interactive);
  }, [map, interactive]);

  useEffect(() => {
    if (!map) return;
    const overlays: { setMap(target: kakao.maps.Map | null): void }[] = [];
    const bounds = new kakao.maps.LatLngBounds();
    for (const line of lines) {
      const path = line.path.map(([lat, lng]) => new kakao.maps.LatLng(lat, lng));
      path.forEach((p) => bounds.extend(p));
      overlays.push(
        new kakao.maps.Polyline({
          map,
          path,
          strokeWeight: line.weight ?? 5,
          strokeColor: line.color,
          strokeOpacity: line.opacity ?? 0.9,
          strokeStyle: line.dashed ? "shortdash" : "solid",
        }),
      );
    }
    for (const marker of markers) {
      const position = new kakao.maps.LatLng(marker.lat, marker.lng);
      bounds.extend(position);
      overlays.push(
        new kakao.maps.CustomOverlay({
          map,
          position,
          content: markerHtml(marker),
          yAnchor: 1,
          zIndex: 3,
        }),
      );
    }
    boundsRef.current = bounds.isEmpty() ? null : bounds;
    const frame = markers.map((m) => `${m.lat.toFixed(4)},${m.lng.toFixed(4)}`).join(";");
    if (frame !== frameRef.current) touchedRef.current = false;
    frameRef.current = frame;
    if (boundsRef.current && !touchedRef.current) map.setBounds(boundsRef.current, 48, 48, 48, 48);
    return () => overlays.forEach((o) => o.setMap(null));
  }, [map, lines, markers]);

  useEffect(() => {
    const el = container.current;
    if (!map || !el) return;
    // Refit on resize until the traveller moves the map.
    const markTouched = () => {
      touchedRef.current = true;
    };
    el.addEventListener("pointerdown", markTouched);
    el.addEventListener("wheel", markTouched, { passive: true });
    const observer = new ResizeObserver(() => {
      map.relayout();
      if (!touchedRef.current && boundsRef.current) {
        map.setBounds(boundsRef.current, 48, 48, 48, 48);
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.removeEventListener("pointerdown", markTouched);
      el.removeEventListener("wheel", markTouched);
    };
  }, [map]);

  return (
    <div className="relative isolate size-full">
      <div ref={container} className="size-full" />
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-zinc-100 p-4 text-center text-sm text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
          <p className="font-semibold">{error}</p>
          <p>카카오 개발자 콘솔에 이 사이트 도메인이 등록됐는지 확인하세요.</p>
        </div>
      )}
    </div>
  );
}
