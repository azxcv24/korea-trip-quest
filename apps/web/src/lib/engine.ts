"use client";

// The planning engine runs in the browser. It is built once per set of keys; the real track and
// road geometry (public/network/shapes.json.gz, ~2MB) is downloaded once and cached by the
// service worker. Without it the planner still works, with straight-line estimates.

import { browserCache } from "@/engine/cache";
import { RealPaths, type RealPathData } from "@/engine/network/paths";
import { type EngineKeys, type ProviderError, type Services, buildServices } from "@/engine/services";

import { kakaoKeywordSearch } from "./kakao";
import { asset } from "./paths";
import { loadSettings } from "./settings";

let paths: Promise<RealPaths> | null = null;

async function gunzipJson(res: Response): Promise<unknown> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  // Some hosts send .gz with Content-Encoding: gzip, so the browser has already unpacked it.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

function loadPaths(): Promise<RealPaths> {
  paths ??= fetch(asset("/network/shapes.json.gz"))
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return gunzipJson(res);
    })
    .then((data) => new RealPaths(data as RealPathData))
    .catch((e) => {
      console.warn("real path data unavailable; using straight-line estimates", e);
      paths = null; // try again next time
      return new RealPaths();
    });
  return paths;
}

const cache = typeof window === "undefined" ? null : browserCache();

const ERRORS_KEY = "ktq:errors";

/** Upstream failures in this browser tab (shown on the settings page), newest first. */
export function recentErrors(): ProviderError[] {
  try {
    const list = JSON.parse(sessionStorage.getItem(ERRORS_KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? (list as ProviderError[]) : [];
  } catch {
    return [];
  }
}

function rememberError(error: ProviderError): void {
  try {
    sessionStorage.setItem(ERRORS_KEY, JSON.stringify([error, ...recentErrors()].slice(0, 20)));
  } catch {
    // storage full or blocked: the console warning is enough
  }
}
let built: { signature: string; services: Promise<Services> } | null = null;

export function getServices(settings: EngineKeys = loadSettings()): Promise<Services> {
  const keys: EngineKeys = {
    kakaoJsKey: settings.kakaoJsKey,
    odsayKey: settings.odsayKey,
    tmapKey: settings.tmapKey,
    tagoKey: settings.tagoKey,
    tagoRelayUrl: settings.tagoRelayUrl,
    osrm: settings.osrm,
  };
  const signature = JSON.stringify(keys);
  if (built?.signature === signature) return built.services;
  const services = loadPaths().then((realPaths) =>
    buildServices(keys, {
      paths: realPaths,
      cache: cache ?? browserCache(),
      kakaoSearch: keys.kakaoJsKey ? kakaoKeywordSearch(keys.kakaoJsKey) : null,
      onError: rememberError,
    }),
  );
  built = { signature, services };
  return services;
}
