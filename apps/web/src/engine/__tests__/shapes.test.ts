import { describe, expect, it } from "vitest";

import { MemoryCache } from "../cache";
import type { LatLng } from "../models";
import type { Fetch } from "../providers/http";
import { OsrmRouter, Shaper, simplify } from "../shapes";

const CAR = "https://osrm.test/car";
const FOOT = "https://osrm.test/foot";
const SEOUL: LatLng = [37.5547, 126.9707];
const CITY_HALL: LatLng = [37.5663, 126.9779];

function fake(status: number, body: unknown): Fetch & { urls: URL[] } {
  const urls: URL[] = [];
  const f = (async (input: RequestInfo | URL) => {
    urls.push(new URL(String(input)));
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as Fetch & { urls: URL[] };
  f.urls = urls;
  return f;
}

const osrmOk = (...lnglat: [number, number][]) => ({ code: "Ok", routes: [{ geometry: { type: "LineString", coordinates: lnglat } }] });
const shaper = (fetch: Fetch, car: string | null = CAR, foot: string | null = FOOT) => new Shaper(new OsrmRouter(new MemoryCache(), { car, foot }, 2, fetch));

describe("street shapes", () => {
  it("walks follow footpaths and are cached", async () => {
    const fetch = fake(200, osrmOk([126.9707, 37.5547], [126.97, 37.562], [126.9779, 37.5663]));
    const s = shaper(fetch);
    const path = await s.shape("walk", [SEOUL, CITY_HALL]);
    expect(path).toEqual([
      [37.5547, 126.9707],
      [37.562, 126.97],
      [37.5663, 126.9779],
    ]);
    expect(fetch.urls[0].pathname.startsWith("/foot/route/v1/foot/")).toBe(true);
    expect(fetch.urls[0].searchParams.get("geometries")).toBe("geojson");
    expect(await s.shape("walk", [SEOUL, CITY_HALL])).toEqual(path);
    expect(fetch.urls).toHaveLength(1);
  });

  it("buses route through at most 25 of their stops", async () => {
    const fetch = fake(200, osrmOk([126.97, 37.55], [127.0, 37.6]));
    const stops = Array.from({ length: 60 }, (_, i) => [37.5 + i * 0.001, 127.0] as LatLng);
    expect(await shaper(fetch).shape("intercity_bus", stops)).toBeTruthy();
    expect(fetch.urls[0].pathname.split("/").pop()!.split(";")).toHaveLength(25);
  });

  it("rail, short walks and missing routes keep their lines", async () => {
    const fetch = fake(200, { code: "NoRoute", routes: [] });
    const s = shaper(fetch);
    expect(await s.shape("train_high_speed", [SEOUL, CITY_HALL])).toBeNull();
    expect(await s.shape("walk", [SEOUL, [37.5549, 126.9708]])).toBeNull(); // 약 25m
    expect(fetch.urls).toHaveLength(0);
    expect(await s.shape("city_bus", [SEOUL, CITY_HALL])).toBeNull();
    expect(await s.shape("city_bus", [SEOUL, CITY_HALL])).toBeNull();
    expect(fetch.urls).toHaveLength(1); // NoRoute도 캐시해서 다시 묻지 않는다
  });

  it("pauses a failing server", async () => {
    const fetch = fake(503, "down");
    const s = shaper(fetch);
    for (let i = 0; i < 5; i++) expect(await s.shape("city_bus", [SEOUL, [37.6 + i / 100, 127.0]])).toBeNull();
    expect(fetch.urls).toHaveLength(3);
    expect(s.available).toBe(false);
  });

  it("treats NoRoute (HTTP 400) as an answer, and never asks about places outside Korea", async () => {
    const fetch = fake(400, { code: "NoRoute", message: "Impossible route" });
    const s = shaper(fetch, CAR, null);
    for (let i = 0; i < 5; i++) expect(await s.shape("city_bus", [[37.5, 127.0], [37.6 + i / 100, 127.1]])).toBeNull();
    expect(s.available).toBe(true);
    expect(fetch.urls).toHaveLength(5);
    expect(await s.shape("city_bus", [[0, 0], [0.1, 0.1]])).toBeNull();
    expect(fetch.urls).toHaveLength(5);
  });

  it("simplify drops collinear points", () => {
    const line: LatLng[] = [...Array.from({ length: 50 }, (_, i) => [37.0, 127.0 + i * 0.001] as LatLng), [37.01, 127.05]];
    const out = simplify(line);
    expect(out[0]).toEqual(line[0]);
    expect(out[out.length - 1]).toEqual(line[line.length - 1]);
    expect(out).toHaveLength(3);
  });

  it("without a router every leg keeps its line", async () => {
    const s = new Shaper(null);
    expect(s.available).toBe(false);
    expect(await s.shapeMany([{ mode: "walk", path: [SEOUL, CITY_HALL] }])).toEqual([null]);
  });
});

it("stops asking once paused, even for requests already queued", async () => {
  const fetch = fake(503, "down");
  const s = new Shaper(new OsrmRouter(new MemoryCache(), { car: CAR, foot: FOOT }, 2, fetch));
  const legs = Array.from({ length: 12 }, (_, i) => ({ mode: "city_bus" as const, path: [SEOUL, [37.6 + i / 100, 127.0]] as LatLng[] }));
  expect(await s.shapeMany(legs)).toEqual(Array(12).fill(null));
  expect(fetch.urls.length).toBeLessThanOrEqual(5);
  expect(s.available).toBe(false);
});
