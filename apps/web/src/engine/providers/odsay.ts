// ODsay LAB 대중교통 길찾기 (searchPubTransPathT) — 도시 내 경로.
//
// https://lab.odsay.com/guide/releaseReference#searchPubTransPathT
// ODsay는 소요 시간만 주고 출발 시각(시간표)은 주지 않는다. 그래서 탑승마다 배차 대기를 추정해
// 넣고 시각을 ESTIMATED로 표시한다. 약관상 결과 저장 금지 → 캐시하지 않는다.
// 브라우저에서 부르려면 ODsay LAB에서 "Web" 키를 만들고 이 사이트 주소(URI)를 등록해야 한다.

import { distanceKm } from "../geo";
import { type Constraints, type Itinerary, type LatLng, type Leg, type Mode, type Place, itinerary, leg, place } from "../models";
import { MINUTE } from "../time";
import { type RouteProvider, type RouteQuery, UpstreamError } from "./base";
import { type Fetch, requestJson } from "./http";

export const SEARCH_URL = "https://api.odsay.com/v1/api/searchPubTransPathT";

// trafficType: 1 지하철, 2 버스, 3 도보 (도시 간 결과는 4 열차, 5 고속, 6 시외)
const TRAFFIC: Record<number, Mode> = { 1: "subway", 2: "city_bus", 4: "train_normal", 5: "express_bus", 6: "intercity_bus" };
const VILLAGE_BUS_TYPES = new Set([3]); // lane.type 3 = 마을버스
const NO_RESULT_CODES = new Set(["-98", "-99", "3", "4", "5", "6"]); // 700m 이내, 결과 없음, 정류장 없음 …
export const WAIT_MIN: Partial<Record<Mode, number>> = { subway: 3, city_bus: 6, village_bus: 8 };
const ESTIMATE_NOTE = "ODsay는 시간표를 주지 않아 대기 시간을 배차 간격 평균으로 추정했습니다";

type Raw = Record<string, unknown>;

/** Python's int(x or 0): accepts numbers and numeric strings, throws on anything else. */
export function pyInt(value: unknown): number {
  if (value === null || value === undefined || value === "" || value === 0 || value === false) return 0;
  const n = typeof value === "string" ? Number(value.trim()) : Number(value);
  if (!Number.isFinite(n) || (typeof value === "string" && !/^\s*[-+]?\d+\s*$/.test(value))) throw new RangeError(`not an int: ${String(value)}`);
  return Math.trunc(n);
}

function errorOf(data: Raw): [string, string] | null {
  let err = data.error;
  if (err === undefined || err === null) return null;
  if (Array.isArray(err)) err = err.length ? err[0] : {};
  if (!err || typeof err !== "object") return ["", String(err)];
  const e = err as Raw;
  return [String(e.code ?? ""), String(e.message || e.msg || "")];
}

/** 0 = 모두, 1 = 지하철만, 2 = 버스만; null = no city transit allowed at all. */
export function searchPathType(c: Constraints): number | null {
  const subway = c.allowed_modes.includes("subway");
  const bus = c.allowed_modes.includes("city_bus") || c.allowed_modes.includes("village_bus");
  if (subway && bus) return 0;
  if (subway) return 1;
  if (bus) return 2;
  return null;
}

export class OdsayProvider implements RouteProvider {
  readonly name = "odsay";

  constructor(
    private readonly key: string,
    private readonly maxKm = 60.0,
    private readonly fetchImpl?: Fetch,
  ) {}

  async search(query: RouteQuery): Promise<Itinerary[]> {
    const { origin: o, destination: d, constraints: c } = query;
    const pathType = searchPathType(c);
    if (pathType === null || distanceKm(o, d) > this.maxKm) return [];
    const data = await requestJson("odsay", SEARCH_URL, {
      params: {
        apiKey: this.key,
        SX: o.lng.toFixed(6),
        SY: o.lat.toFixed(6),
        EX: d.lng.toFixed(6),
        EY: d.lat.toFixed(6),
        OPT: 0,
        SearchType: 0,
        SearchPathType: pathType,
      },
      fetch: this.fetchImpl,
    });
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new UpstreamError("odsay", `예상하지 못한 응답: ${JSON.stringify(data)?.slice(0, 200)}`);
    const err = errorOf(data as Raw);
    if (err) {
      const [code, message] = err;
      if (NO_RESULT_CODES.has(code)) return [];
      throw new UpstreamError("odsay", `${code} ${message}`.trim());
    }
    const result = ((data as Raw).result ?? {}) as Raw;
    const paths = Array.isArray(result.path) ? result.path : [];
    const out: Itinerary[] = [];
    for (const path of paths) {
      let it: Itinerary | null = null;
      try {
        it = toItinerary(path as Raw, query, this.name);
      } catch {
        it = null; // 형식이 이상한 경로는 버린다
      }
      if (it !== null) out.push(it);
    }
    return out;
  }
}

function point(name: unknown, x: unknown, y: unknown): Place | null {
  const lat = Number(y);
  const lng = Number(x);
  if (x === null || x === undefined || y === null || y === undefined || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return place(String(name || "정류장"), lat, lng);
}

/** Turn one ODsay path into an itinerary starting at the query time. */
export function toItinerary(path: Raw, q: RouteQuery, provider: string): Itinerary | null {
  const subs = (Array.isArray(path.subPath) ? path.subPath : []).filter((s): s is Raw => !!s && typeof s === "object");
  const c = q.constraints;
  // 도보 구간에는 좌표가 없어서 앞뒤 탑승 구간의 정류장으로 채운다
  const stops: ([Place, Place] | null)[] = [];
  for (const sp of subs) {
    if (pyInt(sp.trafficType ?? 3) === 3) {
      stops.push(null);
      continue;
    }
    const a = point(sp.startName, sp.startX, sp.startY);
    const b = point(sp.endName, sp.endX, sp.endY);
    if (a === null || b === null) return null;
    stops.push([a, b]);
  }

  let t = q.depart;
  const legs: Leg[] = [];
  let rides = 0;
  for (const [idx, sp] of subs.entries()) {
    const traffic = pyInt(sp.trafficType ?? 3);
    const minutes = pyInt(sp.sectionTime);
    const meters = pyInt(sp.distance);
    if (traffic === 3) {
      const prev = [...stops.slice(0, idx)].reverse().find((s) => s)?.[1] ?? q.origin;
      const next = stops.slice(idx + 1).find((s) => s)?.[0] ?? q.destination;
      if (minutes <= 0 && meters <= 0) continue;
      legs.push(
        leg({
          mode: "walk",
          origin: prev,
          destination: next,
          depart: t,
          arrive: t + minutes * MINUTE,
          distance_m: meters,
          path: [
            [prev.lat, prev.lng],
            [next.lat, next.lng],
          ],
          timing: "estimated",
        }),
      );
      t = legs[legs.length - 1].arrive;
      continue;
    }
    let mode: Mode | undefined = TRAFFIC[traffic];
    if (mode === undefined) return null;
    const lanes = (Array.isArray(sp.lane) ? sp.lane : []).filter((l): l is Raw => !!l && typeof l === "object");
    const lane = lanes[0] ?? {};
    if (mode === "city_bus" && VILLAGE_BUS_TYPES.has(pyInt(lane.type))) mode = "village_bus";
    if (mode === "train_normal" && String(lane.name || "").includes("KTX")) mode = "train_high_speed";
    let line = (lane.busNo || lane.name || null) as unknown;
    if ((mode === "city_bus" || mode === "village_bus") && line && lanes.length > 1) line = `${String(line)} 외 ${lanes.length - 1}개`;
    const [a, b] = stops[idx] ?? [q.origin, q.destination];
    const passStops = (sp.passStopList ?? {}) as Raw;
    const stations = Array.isArray(passStops.stations) ? passStops.stations : [];
    const shape: LatLng[] = stations
      .filter((s): s is Raw => !!s && typeof s === "object" && !!(s as Raw).x && !!(s as Raw).y)
      .map((s) => [Number(s.y), Number(s.x)] as LatLng);
    let wait = WAIT_MIN[mode] ?? 10;
    if (rides) wait = Math.max(wait, c.min_transfer_minutes);
    const depart = t + wait * MINUTE;
    const stationCount = sp.stationCount;
    legs.push(
      leg({
        mode,
        line: line ? String(line) : null,
        origin: a,
        destination: b,
        depart,
        arrive: depart + minutes * MINUTE,
        distance_m: meters,
        stop_count: typeof stationCount === "number" ? stationCount : stationCount ? pyInt(stationCount) : null,
        path: shape.length
          ? shape
          : [
              [a.lat, a.lng],
              [b.lat, b.lng],
            ],
        timing: "estimated",
      }),
    );
    t = legs[legs.length - 1].arrive;
    rides += 1;
  }

  if (!legs.length) return null;
  const payment = ((path.info ?? {}) as Raw).payment;
  return itinerary(provider, legs, {
    quoted_fare_krw: payment !== null && payment !== undefined && payment !== "" ? pyInt(payment) : null,
    notes: [ESTIMATE_NOTE],
  });
}

