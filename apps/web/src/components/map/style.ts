import type { MapOptions } from "maplibre-gl";

import { BASE_PATH } from "@/lib/paths";

type StyleSpecification = Exclude<MapOptions["style"], string | undefined>;
type LayerSpecification = StyleSpecification["layers"][number];

/**
 * OpenStreetMap vector tiles. OpenFreeMap needs no key and has no usage limits; point
 * NEXT_PUBLIC_MAP_STYLE_URL at another MapLibre style (MapTiler, Stadia, a self-hosted
 * Protomaps/PMTiles style…) to switch providers.
 */
export const STYLE_URL =
  process.env.NEXT_PUBLIC_MAP_STYLE_URL || "https://tiles.openfreemap.org/styles/liberty";

/** Natural Earth 1:10m coastline and 시도 boundaries, bundled so a map always renders. */
export const BASE_DATA_URL = `${BASE_PATH}/map/korea-base.geojson`;

const STYLE_TIMEOUT_MS = 6000;

// 한국어 이름이 있으면 한국어로, 없으면 현지 이름으로
const KOREAN_NAME = ["coalesce", ["get", "name:ko"], ["get", "name"]];

export function localize(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer): LayerSpecification => {
      if (layer.type !== "symbol") return layer;
      const field = layer.layout?.["text-field"];
      if (field === undefined || !JSON.stringify(field).includes("name")) return layer;
      return {
        ...layer,
        layout: { ...layer.layout, "text-field": KOREAN_NAME as typeof field },
      };
    }),
  };
}

/**
 * Bundled Korea vector tiles (Overture Maps / OpenStreetMap): see scripts/build-korea-tiles.py.
 * Keep the version in sync with KOREA_TILES_VERSION in public/sw.js; bump both when rebuilding.
 */
export const KOREA_TILES_VERSION = "2026-10-21";
export const KOREA_TILES_PATH = `${BASE_PATH}/map/korea.pmtiles?v=${KOREA_TILES_VERSION}`;

const OSM_ATTRIBUTION =
  '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> · <a href="https://overturemaps.org">Overture Maps</a>';
const LAND = "#f2efe9";
const WATER = "#b5d0e3";
const ROAD_CLASS = ["get", "class"] as const;

/**
 * The app's own base map, used when the vector style above cannot be reached (offline, blocked
 * networks). Real roads, railways, coastline, water and Korean place names from bundled tiles,
 * over a Natural Earth outline that is always cached so something shows even before the tiles are.
 */
export function fallbackStyle(origin: string): StyleSpecification {
  return {
    version: 8,
    glyphs: `${origin}${BASE_PATH}/map/fonts/{fontstack}/{range}.pbf`,
    sources: {
      outline: {
        type: "geojson",
        data: `${origin}${BASE_DATA_URL}`,
        attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>',
      },
      korea: {
        type: "vector",
        url: `pmtiles://${origin}${KOREA_TILES_PATH}`,
        attribution: OSM_ATTRIBUTION,
      },
    },
    layers: [
      { id: "sea", type: "background", paint: { "background-color": WATER } },
      {
        id: "outline-land",
        type: "fill",
        source: "outline",
        filter: ["==", ["get", "kind"], "land"],
        paint: { "fill-color": LAND },
      },
      { id: "land", type: "fill", source: "korea", "source-layer": "land", paint: { "fill-color": LAND } },
      { id: "water", type: "fill", source: "korea", "source-layer": "water", paint: { "fill-color": WATER } },
      {
        id: "waterway",
        type: "line",
        source: "korea",
        "source-layer": "waterway",
        paint: { "line-color": WATER, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.8, 14, 2.5] },
      },
      {
        id: "boundary",
        type: "line",
        source: "korea",
        "source-layer": "boundary",
        paint: {
          "line-color": "#a29fb3",
          "line-width": ["match", ["get", "admin"], "country", 1.6, 0.9],
          "line-dasharray": [3, 2],
        },
      },
      {
        id: "road-casing",
        type: "line",
        source: "korea",
        "source-layer": "road",
        minzoom: 9.5,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["match", ROAD_CLASS, "motorway", "#e0a46d", "trunk", "#e3b98a", "#d6ccbb"],
          "line-width": [
            "interpolate", ["linear"], ["zoom"],
            9.5, ["match", ROAD_CLASS, "motorway", 3.6, "trunk", 3, "primary", 2.4, 1.8],
            10, ["match", ROAD_CLASS, "motorway", 4, "trunk", 3.2, "primary", 2.6, 2],
            14, ["match", ROAD_CLASS, "motorway", 10, "trunk", 9, "primary", 8, 6],
          ],
        },
      },
      {
        id: "road",
        type: "line",
        source: "korea",
        "source-layer": "road",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          // 전국 축척에서는 도로를 옅게 — 위에 그리는 여행 경로선이 먼저 보이도록
          // 작은 축척에서 흰 도로는 바탕에 묻히므로 회갈색으로, 확대하면 테두리 있는 흰 도로로
          "line-color": [
            "interpolate", ["linear"], ["zoom"],
            8, ["match", ROAD_CLASS, "motorway", "#f7c590", "trunk", "#fad7ab", "primary", "#f6dcb3", "#d9cfbf"],
            10, ["match", ROAD_CLASS, "motorway", "#f7c590", "trunk", "#fad7ab", "primary", "#fde8c4", "#ffffff"],
          ],
          "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.65, 8, 1],
          "line-width": [
            "interpolate", ["linear"], ["zoom"],
            5, ["match", ROAD_CLASS, "motorway", 0.7, "trunk", 0.5, 0.4],
            8, ["match", ROAD_CLASS, "motorway", 1.6, "trunk", 1.2, "primary", 1, 0.8],
            10, ["match", ROAD_CLASS, "motorway", 2.8, "trunk", 2.2, "primary", 1.8, 1.2],
            14, ["match", ROAD_CLASS, "motorway", 8, "trunk", 7, "primary", 6, 4.5],
          ],
        },
      },
      {
        id: "rail",
        type: "line",
        source: "korea",
        "source-layer": "rail",
        paint: {
          "line-color": "#8a8a8a",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.7, 10, 1.6, 14, 3],
        },
      },
      {
        id: "rail-hatch",
        type: "line",
        source: "korea",
        "source-layer": "rail",
        minzoom: 9,
        paint: {
          "line-color": "#ffffff",
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.6, 14, 1.6],
          "line-dasharray": [3, 3],
        },
      },
      {
        // 전국 축척에서는 시·도 이름만
        id: "place-region",
        type: "symbol",
        source: "korea",
        "source-layer": "place",
        maxzoom: 8,
        filter: ["==", ["get", "kind"], "region"],
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 13,
          "text-letter-spacing": 0.1,
          "text-padding": 8,
        },
        paint: { "text-color": "#8a86a0", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      },
      {
        id: "place",
        type: "symbol",
        source: "korea",
        "source-layer": "place",
        minzoom: 7,
        filter: ["!=", ["get", "kind"], "region"],
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": ["match", ["get", "kind"], "city", 13, "county", 12, 11],
          "symbol-sort-key": ["-", 0, ["get", "rank"]],
          "text-padding": 6,
        },
        paint: { "text-color": "#3f3f46", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      },
    ],
  } as StyleSpecification;
}

export interface LoadedStyle {
  style: StyleSpecification;
  /** true when the vector style could not be reached and the bundled base map is shown */
  fallback: boolean;
}

let pending: Promise<LoadedStyle> | null = null;

async function fetchStyle(): Promise<LoadedStyle> {
  try {
    const res = await fetch(STYLE_URL, { signal: AbortSignal.timeout(STYLE_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`style ${res.status}`);
    return { style: localize((await res.json()) as StyleSpecification), fallback: false };
  } catch {
    return { style: fallbackStyle(window.location.origin), fallback: true };
  }
}

/** The vector style, fetched once per page; retried on the next map if it fell back. */
export function loadStyle(): Promise<LoadedStyle> {
  const current = (pending ??= fetchStyle());
  void current.then((result) => {
    if (result.fallback && pending === current) pending = null;
  });
  return current;
}
