"use client";

import {
  addProtocol,
  getVersion,
  LngLatBounds,
  MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
  type GeoJSONSource,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Protocol } from "pmtiles";
import { useEffect, useRef, useState } from "react";

import { BASE_PATH } from "@/lib/paths";

import { markerHtml } from "./markers";
import { fallbackStyle, loadStyle } from "./style";
import type { MapLine, MapViewProps } from "./types";

// Copied into public/ by scripts/copy-maplibre-worker.mjs (bundlers don't emit v6's worker file).
setWorkerUrl(`${BASE_PATH}/maplibre/maplibre-gl-worker.mjs?v=${getVersion()}`);
// The bundled Korea base map is a single PMTiles file read with HTTP range requests.
addProtocol("pmtiles", new Protocol().tile);

const KOREA: [number, number] = [127.9, 36.4];
const FIT = { padding: 48, maxZoom: 14 };
// 한글 라벨은 서버 글꼴 대신 기기 글꼴로 그린다 (CJK 글리프를 받지 않아 가볍고 오프라인에서도 보인다)
const HANGUL_FONTS = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";
const ROUTES = "ktq-routes";
// 벡터 타일이 이만큼 연달아 실패하거나, 이 시간 안에 하나도 못 받으면 내장 지도로 바꾼다
const TILE_FAILURES_BEFORE_FALLBACK = 4;
const FIRST_TILE_TIMEOUT_MS = 8000;

// Each style's original place-label expressions, so pin-based hiding can be re-applied or undone.
const placeLabels = new WeakMap<MapLibreMap, Map<string, unknown>>();

function rememberPlaceLabels(map: MapLibreMap) {
  const found = new Map<string, unknown>();
  for (const layer of map.getStyle().layers) {
    if (layer.type !== "symbol" || (layer as { "source-layer"?: string })["source-layer"] !== "place") continue;
    const field = layer.layout?.["text-field"];
    // Legacy "{name}" token strings cannot be wrapped in an expression; leave those layers alone.
    if (Array.isArray(field)) found.set(layer.id, field);
  }
  placeLabels.set(map, found);
}

/**
 * Hide the base map's own label for places the trip already pins ("서울" pin → no "서울특별시"
 * label underneath). Works on any style whose place labels come from a "place" source layer.
 */
function hidePinnedPlaceLabels(map: MapLibreMap, pins: string[]) {
  const originals = placeLabels.get(map);
  if (!originals) return;
  const name = ["coalesce", ["get", "name"], ""];
  // "서울" 핀 → "서울", "서울특별시"는 숨기지만 이름이 길게 이어지는 다른 곳은 남긴다
  const hide = [
    "any",
    ...pins
      .filter((p) => p.trim())
      .map((p) => [
        "all",
        ["==", ["index-of", p, name], 0],
        ["<=", ["-", ["length", name], p.length], 3],
      ]),
  ];
  for (const [id, base] of originals) {
    map.setLayoutProperty(id, "text-field", (pins.length ? ["case", hide, "", base] : base) as never);
  }
}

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
  const pinsRef = useRef<string[]>([]);
  // 사용자가 지도를 움직였으면 경로선이 바뀌어도(모양 보강, 도착 표시) 다시 맞추지 않는다
  const touchedRef = useRef(false);
  const frameRef = useRef("");
  const boundsRef = useRef<LngLatBounds | null>(null);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let cancelled = false;
    let instance: MapLibreMap | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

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
      m.on("style.load", () => {
        addRouteLayers(m, dataRef.current);
        rememberPlaceLabels(m);
        hidePinnedPlaceLabels(m, pinsRef.current);
      });
      m.once("load", () => {
        addRouteLayers(m, dataRef.current);
        if (!placeLabels.has(m)) rememberPlaceLabels(m);
        if (!cancelled) setMap(m);
      });

      if (!usingFallback) {
        let failures = 0;
        let loadedTile = false;
        let switched = false;
        const toFallback = () => {
          if (switched || loadedTile || cancelled) return;
          switched = true;
          m.setStyle(fallbackStyle(window.location.origin));
          setFallback(true);
        };
        m.on("sourcedata", (e) => {
          if (e.sourceId !== ROUTES && e.tile) loadedTile = true;
        });
        m.on("error", (e) => {
          const { sourceId } = e as unknown as { sourceId?: string };
          if (!sourceId || sourceId === ROUTES) return;
          // 오프라인이면 첫 실패에서 바로 (예: 타일 목록(TileJSON)을 못 받으면 오류는 한 번뿐이다)
          if (++failures >= TILE_FAILURES_BEFORE_FALLBACK || !navigator.onLine) toFallback();
        });
        timer = setTimeout(toFallback, FIRST_TILE_TIMEOUT_MS);
      }
    });

    return () => {
      cancelled = true;
      clearTimeout(timer);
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
    pinsRef.current = markers.map((m) => m.label);
    hidePinnedPlaceLabels(map, pinsRef.current);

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
    // 다른 여행·경유지로 바뀌면 새로 맞추고, 같은 여행에서 선만 바뀌면 손대지 않은 경우에만 조용히
    const frame = markers.map((m) => `${m.lat.toFixed(4)},${m.lng.toFixed(4)}`).join(";");
    const newFrame = frame !== frameRef.current;
    frameRef.current = frame;
    if (newFrame) touchedRef.current = false;
    if (boundsRef.current && !touchedRef.current) {
      map.fitBounds(boundsRef.current, { ...FIT, animate: newFrame });
    }
    return () => placed.forEach((m) => m.remove());
  }, [map, lines, markers]);

  useEffect(() => {
    const el = container.current;
    if (!map || !el) return;
    // Until the traveller pans or zooms, keep the route framed whenever the layout changes size
    // (rotation, split view, or the map mounting before its flex container has settled).
    const markTouched = () => {
      touchedRef.current = true;
    };
    el.addEventListener("pointerdown", markTouched);
    el.addEventListener("wheel", markTouched, { passive: true });
    const observer = new ResizeObserver(() => {
      map.resize();
      if (!touchedRef.current && boundsRef.current) {
        map.fitBounds(boundsRef.current, { ...FIT, animate: false });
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
    <div className="relative isolate size-full bg-[#d6e6f2]">
      <div ref={container} className="size-full" />
      {fallback && (
        <span
          title="지도 서버에 연결하지 못해 앱에 들어 있는 한국 지도(주요 도로·철도·지명)를 보여 줍니다"
          className="pointer-events-none absolute bottom-10 left-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-600 shadow-sm"
        >
          내장 지도 (간략)
        </span>
      )}
    </div>
  );
}
