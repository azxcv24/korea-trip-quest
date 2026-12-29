// Offline support. Plans live in IndexedDB and the planner runs in the page, so a cached page shell
// (plus the network geometry file) is enough to open any saved plan, switch to its backup routes and
// even replan without a connection. Calls to outside APIs are never cached here.
//
// The site may live under a sub-path (GitHub Pages: /<repository>/); every path below is relative
// to the scope this worker was registered with.
//
// Maps: the app's own Korea map (/map/korea.pmtiles, ~7MB) is downloaded once at install and
// answers the map's byte-range requests, so a real base map (major roads, railways, coastline,
// place names) shows even with no connection. Online map tiles are cached as they are viewed.

// Keep in sync with KOREA_TILES_VERSION in src/components/map/style.ts; bump both when rebuilding
// korea.pmtiles. Old versions are removed automatically.
const BASE = new URL(self.registration.scope).pathname.replace(/\/$/, "");
const KOREA_TILES_VERSION = "2026-10-21";
const KOREA_TILES_PATH = `${BASE}/map/korea.pmtiles`;
const KOREA_TILES = `${KOREA_TILES_PATH}?v=${KOREA_TILES_VERSION}`;
const KOREA_TILES_ETAG = `"korea-${KOREA_TILES_VERSION}"`;

const CACHE = "ktq-shell-v6"; // page shell, small /map/ assets and the network geometry
const STATIC_CACHE = "ktq-static-v1"; // hashed build chunks and the MapLibre worker
const MAP_CACHE = "ktq-map-v2"; // online map tiles, styles, glyphs, sprites
const MAX_STATIC_ENTRIES = 300;
const MAX_MAP_ENTRIES = 2000;
// Hosts whose every GET is a map asset (TileJSON, styles, glyphs, sprites, tiles). Other hosts only
// get their .pbf/.mvt tiles cached.
const MAP_HOSTS = new Set(["tiles.openfreemap.org"]);

const SHELL = [
  "/",
  "/new/",
  "/trip/",
  "/settings/",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/map/korea-base.geojson",
  "/map/fonts/Noto Sans Regular/0-255.pbf",
  "/network/shapes.json.gz",
].map((path) => BASE + path);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      // Pages keep being served by the network (or the previous worker) while this downloads.
      .then(() => cacheKoreaTiles())
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  const keep = new Set([CACHE, STATIC_CACHE, MAP_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key))))
      .then(dropOldKoreaTiles)
      .then(() => Promise.all([trim(STATIC_CACHE, MAX_STATIC_ENTRIES), trim(MAP_CACHE, MAX_MAP_ENTRIES)]))
      .then(() => self.clients.claim()),
  );
});

/** Keep only the newest `max` entries (keys() keeps insertion order, oldest first). */
async function trim(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
}

// --- bundled Korea map (PMTiles) --------------------------------------------------------------

let koreaDownload = null; // one in-flight download per worker lifetime
let koreaBlob = null;

function cacheKoreaTiles() {
  koreaDownload ??= (async () => {
    const cache = await caches.open(CACHE);
    if (await cache.match(KOREA_TILES)) return;
    try {
      const response = await fetch(KOREA_TILES);
      if (response.status === 200) await cache.put(KOREA_TILES, response);
    } catch {
      // offline right now; the next install or map view tries again
    }
  })().finally(() => {
    koreaDownload = null;
  });
  return koreaDownload;
}

async function dropOldKoreaTiles() {
  const cache = await caches.open(CACHE);
  for (const request of await cache.keys()) {
    const url = new URL(request.url);
    if (url.pathname === KOREA_TILES_PATH && url.pathname + url.search !== KOREA_TILES) {
      await cache.delete(request);
    }
  }
}

/** Serve PMTiles byte ranges from the cached file (the Cache API cannot store 206 responses). */
async function koreaTiles(event) {
  const { request } = event;
  const url = new URL(request.url);
  if (url.pathname + url.search !== KOREA_TILES) return fetch(request); // another version
  koreaBlob ??= caches
    .match(KOREA_TILES, { cacheName: CACHE })
    .then((cached) => cached?.blob() ?? null)
    .then((blob) => {
      if (!blob) koreaBlob = null; // not cached yet: ask again next time
      return blob;
    });
  const blob = await koreaBlob;
  if (!blob) {
    event.waitUntil(cacheKoreaTiles());
    return fetch(request);
  }
  const size = blob.size;
  const header = request.headers.get("range");
  const headers = { "Content-Type": "application/octet-stream", ETag: KOREA_TILES_ETAG };
  if (!header) return new Response(blob, { status: 200, headers });
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  let start = m && m[1] !== "" ? Number(m[1]) : NaN;
  let end = m && m[2] !== "" ? Number(m[2]) : size - 1;
  if (m && m[1] === "" && m[2] !== "") {
    start = Math.max(0, size - Number(m[2])); // suffix range: the last N bytes
    end = size - 1;
  }
  end = Math.min(end, size - 1);
  if (!m || !Number.isFinite(start) || start > end || start >= size) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      ...headers,
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(end - start + 1),
    },
  });
}

// --- routing ----------------------------------------------------------------------------------

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    const tile = /\.(pbf|mvt)$/.test(url.pathname);
    if (tile) event.respondWith(mapCacheFirst(request));
    else if (MAP_HOSTS.has(url.hostname)) event.respondWith(mapNetworkFirst(request));
    return;
  }
  if (url.pathname === KOREA_TILES_PATH) {
    event.respondWith(koreaTiles(event));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, url.pathname));
  } else if (url.pathname.startsWith(`${BASE}/_next/static/`) || url.pathname.startsWith(`${BASE}/maplibre/`)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
  } else if (["/icons/", "/map/", "/network/"].some((dir) => url.pathname.startsWith(BASE + dir))) {
    event.respondWith(cacheFirst(request, CACHE));
  }
});

// Pages are keyed by path without the query, so /trip/?id=anything falls back to the /trip/ shell.
// Paths are normalised to the trailing-slash form the static export uses.
async function networkFirst(request, pathname) {
  const cache = await caches.open(CACHE);
  const key = pathname.endsWith("/") || /\.[a-z0-9]+$/i.test(pathname) ? pathname : `${pathname}/`;
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected) cache.put(key, response.clone());
    return response;
  } catch {
    return (await cache.match(key)) ?? (await cache.match(`${BASE}/`)) ?? Response.error();
  }
}

async function cacheFirst(request, name) {
  const cache = await caches.open(name);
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
  // Trim on the first write of each worker lifetime, then every 100 writes.
  if (mapPuts++ % 100 === 0) await trim(MAP_CACHE, MAX_MAP_ENTRIES);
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
