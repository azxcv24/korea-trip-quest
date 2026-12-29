// Real street geometry for walking and road legs (OSRM HTTP API over OpenStreetMap).
//
// Route search gives stop-to-stop lines; this turns walking legs into footpaths and bus legs into
// the roads between their stops so the map shows where people actually go. Rail, subway and ferry
// legs keep their station-to-station lines.
//
// The servers are FOSSGIS's public OSRM instances (routing.openstreetmap.de, fair use only), called
// from the traveller's browser. Results are OpenStreetMap data (ODbL) and cached on the device.

import type { Cache } from "./cache";
import type { LatLng, Mode } from "./models";
import { type Fetch, requestJson } from "./providers/http";
import { UpstreamError } from "./providers/base";
import { pyRound, radians } from "./pymath";

export const OSRM_CAR_URL = "https://routing.openstreetmap.de/routed-car";
export const OSRM_FOOT_URL = "https://routing.openstreetmap.de/routed-foot";

const ROAD_MODES = new Set<Mode>(["city_bus", "village_bus", "intercity_bus", "express_bus", "taxi"]);
const SHAPE_TTL_S = 30 * 24 * 3600;
const MAX_WAYPOINTS = 25;
const MIN_WALK_M = 60; // 이보다 짧은 도보는 직선으로 충분
const SIMPLIFY_DEG = 0.00008; // 약 8m
const MAX_POINTS = 1500;
const FAILURES_BEFORE_PAUSE = 3;
const KOREA_BOUNDS = [32.5, 124.0, 39.5, 132.0] as const; // 남, 서, 북, 동
const PAUSE_MS = 600_000;
const PAUSED = Symbol("paused");

function haversineM(a: LatLng, b: LatLng): number {
  const p1 = radians(a[0]);
  const p2 = radians(b[0]);
  const dp = p2 - p1;
  const dl = radians(b[1] - a[1]);
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
}

/** Ramer–Douglas–Peucker in degrees (iterative, so long routes do not overflow the stack). */
export function simplify(points: readonly LatLng[], tolerance = SIMPLIFY_DEG): LatLng[] {
  if (points.length < 3) return [...points];
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const [ay, ax] = points[first];
    const [by, bx] = points[last];
    const dx = bx - ax;
    const dy = by - ay;
    const norm = Math.hypot(dx, dy) || 1e-12;
    let worst = 0.0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const [py, px] = points[i];
      const d = Math.abs(dy * px - dx * py + bx * ay - by * ax) / norm;
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (worst > tolerance && index > 0) {
      keep[index] = true;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function waypoints(path: readonly LatLng[]): LatLng[] {
  if (path.length <= MAX_WAYPOINTS) return [...path];
  const step = (path.length - 1) / (MAX_WAYPOINTS - 1);
  return Array.from({ length: MAX_WAYPOINTS }, (_, i) => path[pyRound(i * step)]);
}

/** Minimal OSRM `route` client with a cache, a concurrency cap and a circuit breaker. */
export class OsrmRouter {
  private failures = 0;
  private pausedUntil = 0;
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(
    private readonly cache: Cache,
    private readonly urls: { car: string | null; foot: string | null } = { car: OSRM_CAR_URL, foot: OSRM_FOOT_URL },
    private readonly concurrency = 2,
    private readonly fetchImpl?: Fetch,
  ) {}

  get available(): boolean {
    return (!!this.urls.car || !!this.urls.foot) && Date.now() >= this.pausedUntil;
  }

  private async gate<T>(job: () => Promise<T>): Promise<T> {
    if (this.active >= this.concurrency) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active += 1;
    try {
      return await job();
    } finally {
      this.active -= 1;
      this.queue.shift()?.();
    }
  }

  async route(profile: "car" | "foot", points: readonly LatLng[]): Promise<LatLng[] | null> {
    const base = this.urls[profile];
    if (!base || points.length < 2 || !this.available) return null;
    const [south, west, north, east] = KOREA_BOUNDS;
    if (!points.every(([lat, lng]) => south <= lat && lat <= north && west <= lng && lng <= east)) return null;
    const coords = points.map(([lat, lng]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(";");
    const key = `osrm:${profile}:${coords}`;
    const cached = await this.cache.get<LatLng[]>(key);
    if (cached !== undefined) return cached.length ? cached : null;
    let data: unknown;
    try {
      data = await this.gate(() =>
        // 기다리는 사이 서버가 쉬기 시작했으면 묻지 않는다
        this.available
          ? requestJson("osrm", `${base.replace(/\/+$/, "")}/route/v1/${profile === "foot" ? "foot" : "driving"}/${coords}`, {
              params: { overview: "full", geometries: "geojson", steps: "false" },
              jsonErrors: true,
              fetch: this.fetchImpl,
            })
          : Promise.resolve(PAUSED),
      );
      if (data === PAUSED) return null;
    } catch (e) {
      if (!(e instanceof UpstreamError)) throw e;
      this.failures += 1;
      if (this.failures >= FAILURES_BEFORE_PAUSE) this.pausedUntil = Date.now() + PAUSE_MS;
      return null;
    }
    this.failures = 0;
    const body = data as { code?: unknown; routes?: { geometry?: { coordinates?: [number, number][] } }[] } | null;
    const coordinates = body?.routes?.[0]?.geometry?.coordinates;
    if (!body || body.code !== "Ok" || !Array.isArray(coordinates)) {
      await this.cache.set(key, [], SHAPE_TTL_S); // NoRoute 등: 다시 묻지 않는다
      return null;
    }
    const line = coordinates.map(([lng, lat]) => [Number(lat), Number(lng)] as LatLng);
    let shape = simplify(line);
    if (shape.length > MAX_POINTS) shape = simplify(line, SIMPLIFY_DEG * 4);
    await this.cache.set(key, shape, SHAPE_TTL_S);
    return shape;
  }
}

export class Shaper {
  constructor(readonly router: OsrmRouter | null) {}

  get available(): boolean {
    return this.router !== null && this.router.available;
  }

  /** Street geometry for a leg, or null to keep the line it already has. */
  async shape(mode: Mode, path: readonly LatLng[]): Promise<LatLng[] | null> {
    if (this.router === null || path.length < 2) return null;
    if (mode === "walk") {
      if (haversineM(path[0], path[path.length - 1]) < MIN_WALK_M) return null;
      return this.router.route("foot", [path[0], path[path.length - 1]]);
    }
    if (ROAD_MODES.has(mode)) return this.router.route("car", waypoints(path));
    return null;
  }

  shapeMany(legs: readonly { mode: Mode; path: readonly LatLng[] }[]): Promise<(LatLng[] | null)[]> {
    return Promise.all(legs.map(({ mode, path }) => this.shape(mode, path)));
  }
}
