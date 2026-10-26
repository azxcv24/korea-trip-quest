import type { MapOptions } from "maplibre-gl";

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
export const BASE_DATA_URL = "/map/korea-base.geojson";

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

/** Offline / fallback base map: sea, land and province outlines from the bundled GeoJSON. */
export const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    base: {
      type: "geojson",
      data: BASE_DATA_URL,
      attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>',
    },
  },
  layers: [
    { id: "sea", type: "background", paint: { "background-color": "#d6e6f2" } },
    {
      id: "land",
      type: "fill",
      source: "base",
      filter: ["==", ["get", "kind"], "land"],
      paint: { "fill-color": "#e7e5df" },
    },
    {
      id: "province",
      type: "fill",
      source: "base",
      filter: ["==", ["get", "kind"], "province"],
      paint: { "fill-color": "#f7f6f2" },
    },
    {
      id: "province-border",
      type: "line",
      source: "base",
      filter: ["==", ["get", "kind"], "province"],
      paint: { "line-color": "#b9b4a6", "line-width": 0.8, "line-dasharray": [3, 2] },
    },
  ],
};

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
    return { style: FALLBACK_STYLE, fallback: true };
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
