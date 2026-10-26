// Offline app shell. Plans themselves live in IndexedDB, so a cached page shell is enough to open
// any saved plan and switch to its backup routes without a connection. API calls are never cached.
// Map tiles, glyphs and sprites are cached as they are viewed, so maps of places already looked at
// keep working offline; the bundled base map (/map/korea-base.geojson) covers everything else.
const CACHE = "ktq-shell-v2";
const MAP_CACHE = "ktq-map-v1";
const MAX_MAP_ENTRIES = 4000;
const SHELL = [
  "/",
  "/new",
  "/trip",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/map/korea-base.geojson",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  const keep = new Set([CACHE, MAP_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/** Vector tiles, glyphs, sprites and style documents from any map host (OpenFreeMap by default). */
function isMapAsset(url) {
  const p = url.pathname;
  return /\.(pbf|mvt)$/.test(p) || p.includes("/fonts/") || p.includes("/sprites/") || p.includes("/styles/");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    if (!isMapAsset(url)) return;
    // Styles change rarely but do change; tiles are immutable per URL.
    event.respondWith(url.pathname.includes("/styles/") ? mapNetworkFirst(request) : mapCacheFirst(request));
    return;
  }
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, url.pathname));
  } else if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/maplibre/") ||
    url.pathname.startsWith("/map/")
  ) {
    event.respondWith(cacheFirst(request));
  }
});

// Pages are keyed by path without the query, so /trip?id=anything falls back to the /trip shell.
async function networkFirst(request, pathname) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(pathname, response.clone());
    return response;
  } catch {
    return (await cache.match(pathname)) ?? (await cache.match("/")) ?? Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

let mapPuts = 0;

async function rememberMapAsset(request, response) {
  const cache = await caches.open(MAP_CACHE);
  await cache.put(request, response);
  if (++mapPuts % 100 === 0) {
    // Oldest first: keys() keeps insertion order.
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_MAP_ENTRIES)).map((k) => cache.delete(k)));
  }
}

async function mapCacheFirst(request) {
  const cached = await caches.match(request, { cacheName: MAP_CACHE });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) void rememberMapAsset(request, response.clone());
  return response;
}

async function mapNetworkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) void rememberMapAsset(request, response.clone());
    return response;
  } catch (e) {
    const cached = await caches.match(request, { cacheName: MAP_CACHE });
    if (cached) return cached;
    throw e;
  }
}
