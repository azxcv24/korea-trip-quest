"use client";

import {
  getVersion,
  LngLatBounds,
  MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
  type GeoJSONSource,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";

import { markerHtml } from "./markers";
import { FALLBACK_STYLE, loadStyle } from "./style";
import type { MapLine, MapViewProps } from "./types";

// Copied into public/ by scripts/copy-maplibre-worker.mjs (bundlers don't emit v6's worker file).
setWorkerUrl(`/maplibre/maplibre-gl-worker.mjs?v=${getVersion()}`);

const KOREA: [number, number] = [127.9, 36.4];
const FIT = { padding: 48, maxZoom: 14 };
// 한글 라벨은 서버 글꼴 대신 기기 글꼴로 그린다 (CJK 글리프를 받지 않아 가볍고 오프라인에서도 보인다)
const HANGUL_FONTS = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
const ROUTES = "ktq-routes";
// 벡터 타일이 이만큼 연달아 실패하고 하나도 못 받았으면 내장 기본 지도로 바꾼다
const TILE_FAILURES_BEFORE_FALLBACK = 4;

interface Collection {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: { color: string; dashed: boolean; weight: number; opacity: number };
    geometry: { type: "LineString"; coordinates: [number, number][] };
  }[];
}

function toCollection(lines: MapLine[]): Collection {
  return {
    type: "FeatureCollection",
    features: lines
      .filter((line) => line.path.length >= 2)
      .map((line) => ({
        type: "Feature",
        properties: {
          color: line.color,
          dashed: !!line.dashed,
          weight: line.weight ?? 5,
          opacity: line.opacity ?? 0.9,
        },
        geometry: { type: "LineString", coordinates: line.path.map(([lat, lng]) => [lng, lat]) },
      })),
  };
}

/** Route layers go under the base map's labels so place names stay readable. */
function addRouteLayers(map: MapLibreMap, data: Collection) {
  if (map.getSource(ROUTES)) return;
  map.addSource(ROUTES, { type: "geojson", data });
  const before = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
  const solid = ["!", ["get", "dashed"]] as const;
  map.addLayer(
    {
      id: `${ROUTES}-casing`,
      type: "line",
      source: ROUTES,
      filter: solid as never,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#ffffff",
        "line-width": ["+", ["get", "weight"], 3],
        "line-opacity": ["*", ["get", "opacity"], 0.9],
      },
    },
    before,
  );
  map.addLayer(
    {
      id: `${ROUTES}-line`,
      type: "line",
      source: ROUTES,
      filter: solid as never,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["get", "weight"],
        "line-opacity": ["get", "opacity"],
      },
    },
    before,
  );
  map.addLayer(
    {
      id: `${ROUTES}-dashed`,
      type: "line",
      source: ROUTES,
      filter: ["get", "dashed"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["get", "weight"],
        "line-opacity": ["get", "opacity"],
        "line-dasharray": [0.6, 1.8],
      },
    },
    before,
  );
}

export default function MapLibreView({ lines, markers, interactive = true }: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [fallback, setFallback] = useState(false);
  const dataRef = useRef<Collection>(toCollection([]));
  const boundsRef = useRef<LngLatBounds | null>(null);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let cancelled = false;
    let instance: MapLibreMap | null = null;

    void loadStyle().then(({ style, fallback: usingFallback }) => {
      if (cancelled) return;
      const m = new MapLibreMap({
        container: el,
        style,
        center: KOREA,
        zoom: 5.5,
        attributionControl: { compact: true },
        localIdeographFontFamily: HANGUL_FONTS,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        maxPitch: 0,
      });
      instance = m;
      m.touchZoomRotate.disableRotation();
      m.keyboard.disableRotation();
      m.addControl(new NavigationControl({ showCompass: false }), "top-right");
      setFallback(usingFallback);

      // Re-add our layers whenever a style (re)loads, e.g. after switching to the fallback.
      m.on("style.load", () => addRouteLayers(m, dataRef.current));
      m.once("load", () => {
        addRouteLayers(m, dataRef.current);
        if (!cancelled) setMap(m);
      });

      if (!usingFallback) {
        let failures = 0;
        let loadedTile = false;
        m.on("sourcedata", (e) => {
          if (e.sourceId !== ROUTES && e.tile) loadedTile = true;
        });
        m.on("error", (e) => {
          const { sourceId } = e as unknown as { sourceId?: string };
          if (loadedTile || !sourceId || sourceId === ROUTES) return;
          if (++failures === TILE_FAILURES_BEFORE_FALLBACK) {
            m.setStyle(FALLBACK_STYLE);
            setFallback(true);
          }
        });
      }
    });

    return () => {
      cancelled = true;
      instance?.remove();
      setMap(null);
    };
  }, []);

  useEffect(() => {
    if (!map) return;
    for (const handler of [
      map.dragPan,
      map.scrollZoom,
      map.boxZoom,
      map.doubleClickZoom,
      map.keyboard,
      map.touchZoomRotate,
    ]) {
      if (interactive) handler.enable();
      else handler.disable();
    }
    if (interactive) map.touchZoomRotate.disableRotation();
  }, [map, interactive]);

  useEffect(() => {
    if (!map) return;
    dataRef.current = toCollection(lines);
    (map.getSource(ROUTES) as GeoJSONSource | undefined)?.setData(dataRef.current);

    const placed = markers.map((marker) => {
      const holder = document.createElement("div");
      holder.innerHTML = markerHtml(marker);
      const element = holder.firstElementChild as HTMLElement;
      element.style.pointerEvents = "none";
      return new Marker({ element, anchor: "bottom" }).setLngLat([marker.lng, marker.lat]).addTo(map);
    });

    const bounds = new LngLatBounds();
    for (const line of lines) for (const [lat, lng] of line.path) bounds.extend([lng, lat]);
    for (const marker of markers) bounds.extend([marker.lng, marker.lat]);
    boundsRef.current = bounds.isEmpty() ? null : bounds;
    if (boundsRef.current) map.fitBounds(boundsRef.current, FIT);
    return () => placed.forEach((m) => m.remove());
  }, [map, lines, markers]);

  useEffect(() => {
    const el = container.current;
    if (!map || !el) return;
    // Until the traveller pans or zooms, keep the route framed whenever the layout changes size
    // (rotation, split view, or the map mounting before its flex container has settled).
    let touched = false;
    const markTouched = () => {
      touched = true;
    };
    el.addEventListener("pointerdown", markTouched);
    el.addEventListener("wheel", markTouched, { passive: true });
    const observer = new ResizeObserver(() => {
      map.resize();
      if (!touched && boundsRef.current) map.fitBounds(boundsRef.current, { ...FIT, animate: false });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.removeEventListener("pointerdown", markTouched);
      el.removeEventListener("wheel", markTouched);
    };
  }, [map]);

  return (
    <div className="relative isolate size-full bg-[#d6e6f2]">
      <div ref={container} className="size-full" />
      {fallback && (
        <span
          title="지도 서버에 연결하지 못해 앱에 들어 있는 기본 지도를 보여 줍니다"
          className="pointer-events-none absolute bottom-2 left-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-600 shadow-sm"
        >
          기본 지도 (오프라인)
        </span>
      )}
    </div>
  );
}
