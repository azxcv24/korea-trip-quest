// TMAP 대중교통 경로 (SK open API) — 도시 내 경로.
//
// https://transit.tmapmobility.com/docs/routes
// `searchDttm`으로 출발 시각을 넘기지만 응답에는 구간별 출발 시각이 없어 대기 시간을 추정한다
// (ESTIMATED). 무료량이 하루 10건이라 ODsay가 없을 때의 보조로 쓴다.

import { distanceKm } from "../geo";
import { type Itinerary, type LatLng, type Leg, type Mode, type Place, itinerary, leg, place } from "../models";
import { yyyymmddhhmm } from "../time";
import { type RouteProvider, type RouteQuery, UpstreamError } from "./base";
import { type Fetch, requestJson } from "./http";
import { WAIT_MIN, pyInt, searchPathType } from "./odsay";

export const ROUTES_URL = "https://apis.openapi.sk.com/transit/routes";
const NO_RESULT_STATUS = new Set([11, 12, 13, 14]); // 너무 가까움, 출발/도착 정류장 없음, 결과 없음
const ESTIMATE_NOTE = "TMAP 응답에 구간별 출발 시각이 없어 대기 시간을 추정했습니다";

type Raw = Record<string, unknown>;

function modeOf(raw: Raw): Mode | null {
  const route = String(raw.route || "");
  switch (String(raw.mode || "").toUpperCase()) {
    case "WALK":
      return "walk";
    case "BUS":
      return pyInt(raw.type) === 3 ? "village_bus" : "city_bus";
    case "SUBWAY":
      return "subway";
    case "EXPRESSBUS":
      return "express_bus";
    case "TRAIN":
      return ["KTX", "SRT"].some((k) => route.includes(k)) ? "train_high_speed" : "train_normal";
    case "AIRPLANE":
      return "flight";
    case "FERRY":
      return "ferry";
  }
  return null;
}

function point(raw: unknown, fallback: Place): Place {
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Raw;
  const lat = Number(r.lat);
  const lng = Number(r.lon);
  if (r.lat === undefined || r.lon === undefined || r.lat === null || r.lon === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return fallback;
  return place(String(r.name || fallback.name), lat, lng);
}

function linestring(text: unknown): LatLng[] {
  const out: LatLng[] = [];
  for (const pair of String(text || "").split(/\s+/)) {
    const parts = pair.split(",");
    if (parts.length !== 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (parts[0] === "" || parts[1] === "" || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    out.push([lat, lng]);
  }
  return out;
}

/** "간선:461" → "461", "수도권2호선" 그대로 */
const routeName = (route: string): string | null => (route ? route.slice(route.indexOf(":") + 1) : null);

export class TmapProvider implements RouteProvider {
  readonly name = "tmap";

  constructor(
    private readonly key: string,
    private readonly maxKm = 60.0,
    private readonly fetchImpl?: Fetch,
  ) {}

  async search(query: RouteQuery): Promise<Itinerary[]> {
    const { origin: o, destination: d } = query;
    if (searchPathType(query.constraints) === null || distanceKm(o, d) > this.maxKm) return [];
    const data = await requestJson("tmap", ROUTES_URL, {
      method: "POST",
      headers: { appKey: this.key, accept: "application/json" },
      json: {
        startX: o.lng.toFixed(6),
        startY: o.lat.toFixed(6),
        endX: d.lng.toFixed(6),
        endY: d.lat.toFixed(6),
        count: 10,
        lang: 0,
        format: "json",
        searchDttm: yyyymmddhhmm(query.depart),
      },
      fetch: this.fetchImpl,
    });
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new UpstreamError("tmap", `예상하지 못한 응답: ${JSON.stringify(data)?.slice(0, 200)}`);
    const body = data as Raw;
    if (body.result && typeof body.result === "object" && !Array.isArray(body.result)) {
      const result = body.result as Raw;
      const status = pyInt(result.status);
      if (NO_RESULT_STATUS.has(status)) return [];
      throw new UpstreamError("tmap", `${status} ${String(result.message ?? "")}`.trim());
    }
    if (body.error && typeof body.error === "object" && !Array.isArray(body.error)) {
      const error = body.error as Raw;
      throw new UpstreamError("tmap", String(error.message || JSON.stringify(error)));
    }
    const plan = ((body.metaData ?? {}) as Raw).plan as Raw | undefined;
    const plans = Array.isArray(plan?.itineraries) ? plan.itineraries : [];
    const out: Itinerary[] = [];
    for (const p of plans) {
      let it: Itinerary | null = null;
      try {
        it = toItinerary(p as Raw, query, this.name);
      } catch {
        it = null;
      }
      if (it !== null) out.push(it);
    }
    return out;
  }
}

export function toItinerary(plan: Raw, q: RouteQuery, provider: string): Itinerary | null {
  let t = q.depart;
  const legs: Leg[] = [];
  let here = q.origin;
  let rides = 0;
  const rawLegs = (Array.isArray(plan.legs) ? plan.legs : []).filter((l): l is Raw => !!l && typeof l === "object");
  for (const [idx, raw] of rawLegs.entries()) {
    const mode = modeOf(raw);
    if (mode === null) return null;
    const seconds = pyInt(raw.sectionTime);
    const meters = pyInt(raw.distance);
    const last = idx === rawLegs.length - 1;
    const a = point(raw.start, here);
    const b = point(raw.end, last ? q.destination : a);
    let shape: LatLng[];
    let depart: number;
    if (mode === "walk") {
      if (seconds <= 0 && meters <= 0) continue;
      const steps = Array.isArray(raw.steps) ? raw.steps : [];
      shape = steps.flatMap((step) => linestring((step as Raw | null)?.linestring));
      depart = t;
    } else {
      shape = linestring(((raw.passShape ?? {}) as Raw).linestring);
      let wait = WAIT_MIN[mode] ?? 10;
      if (rides) wait = Math.max(wait, q.constraints.min_transfer_minutes);
      depart = t + wait * 60_000;
      rides += 1;
    }
    const passStops = (raw.passStopList ?? {}) as Raw;
    const stations = Array.isArray(passStops.stationList) ? passStops.stationList : [];
    legs.push(
      leg({
        mode,
        line: mode === "walk" ? null : routeName(String(raw.route || "")),
        origin: a,
        destination: b,
        depart,
        arrive: depart + seconds * 1000,
        distance_m: meters,
        stop_count: mode !== "walk" ? Math.max(0, stations.length - 1) || null : null,
        path: shape.length
          ? shape
          : [
              [a.lat, a.lng],
              [b.lat, b.lng],
            ],
        shaped: shape.length > 2,
        timing: "estimated",
      }),
    );
    t = legs[legs.length - 1].arrive;
    here = b;
  }
  if (!legs.length) return null;
  const fare = (((plan.fare ?? {}) as Raw).regular as Raw | undefined)?.totalFare;
  return itinerary(provider, legs, {
    quoted_fare_krw: fare !== null && fare !== undefined && fare !== "" ? pyInt(fare) : null,
    notes: [ESTIMATE_NOTE],
  });
}
