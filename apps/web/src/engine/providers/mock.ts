// Deterministic synthetic *city* transit (시내·마을버스, 지하철) for use without API keys.
//
// Every line number and time here is invented. Intercity travel (철도·고속/시외버스·여객선) is the
// network provider's job; this one only fills the gap a real city-routing API (ODsay·TMAP) would
// cover, plus long 시내버스 relays that no API offers yet. Subways only appear inside areas that
// actually have urban rail.

import { distanceKm, lerp } from "../geo";
import { type Constraints, type Itinerary, type Leg, type Mode, type Place, itinerary, leg, place, transitLegs } from "../models";
import { sameMetroArea } from "../network/regions";
import { pairwise, pyRound, removeSuffix } from "../pymath";
import { seed32 } from "../sha1";
import { DAY_MS, type Instant, MINUTE, type TimeOfDay, atKst, kstDay } from "../time";
import type { RouteProvider, RouteQuery } from "./base";

/** 실제 노선 데이터가 있는 구간이면 true → 모의 노선을 만들지 않는다 (예: 제주 간선버스) */
export type Covered = (origin: Place, destination: Place, mode: Mode) => boolean;

const WALK_M_PER_MIN = 75;
const BOARDING_BUFFER_MIN = 5;
const SEARCH_DAYS = 3;
const RELAY_VARIANTS = 2;

const STOP_SPACING_KM: Partial<Record<Mode, number>> = { village_bus: 0.4, city_bus: 0.6, subway: 1.4 };
const SUBWAY_LINES: Record<string, number> = { 수도권: 9, "부산·울산권": 4, 대구권: 3, 광주: 1, 대전: 1 };

interface Service {
  mode: Mode;
  stop_label: string;
  min_km: number;
  max_km: number;
  speed_kmh: number;
  /** 실제 운행 거리 / 직선 거리 */
  detour: number;
  headway_min: number;
  base_fare: number;
  fare_per_km: number;
  access_walk_m: number;
  first: TimeOfDay;
  last: TimeOfDay;
  /** 이 거리마다 노선을 갈아타는 릴레이 (시내버스) */
  hop_km: number | null;
}

const svc = (
  mode: Mode,
  stop_label: string,
  min_km: number,
  max_km: number,
  speed_kmh: number,
  detour: number,
  headway_min: number,
  base_fare: number,
  fare_per_km: number,
  access_walk_m: number,
  first: TimeOfDay,
  last: TimeOfDay,
  hop_km: number | null = null,
): Service => ({ mode, stop_label, min_km, max_km, speed_kmh, detour, headway_min, base_fare, fare_per_km, access_walk_m, first, last, hop_km });

const SERVICES: Service[] = [
  svc("village_bus", "마을버스 정류장", 0.8, 4, 15, 1.4, 12, 1200, 0, 150, 6 * 60, 22 * 60 + 30),
  svc("subway", "역", 2, 40, 33, 1.3, 6, 1400, 20, 500, 5 * 60 + 30, 23 * 60 + 30),
  svc("city_bus", "버스정류장", 1, 700, 22, 1.35, 15, 1500, 0, 250, 5 * 60 + 30, 23 * 60, 30),
];

const seed = (...parts: (string | number)[]): number => seed32(parts.map(String).join("|"));
const key = (p: Place): string => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
const ceilMinutes = (m: number): number => Math.ceil(m) * MINUTE;

function walk(a: Place, b: Place, start: Instant, meters: number): Leg {
  return leg({
    mode: "walk",
    origin: a,
    destination: b,
    depart: start,
    arrive: start + ceilMinutes(meters / WALK_M_PER_MIN),
    distance_m: meters,
    path: [
      [a.lat, a.lng],
      [b.lat, b.lng],
    ],
  });
}

function stop(p: Place, toward: Place, s: Service): Place {
  const km = distanceKm(p, toward);
  const f = km ? Math.min(0.3, s.access_walk_m / 1000 / km) : 0.0;
  const [lat, lng] = lerp(p, toward, f);
  return place(`${p.name} ${s.stop_label}`, lat, lng, p.region);
}

function lineName(s: Service, a: Place, b: Place, route: number): string {
  switch (s.mode) {
    case "city_bus":
      return `${100 + (route % 900)}번`;
    case "village_bus":
      return `마을 ${1 + (route % 30)}`;
    default: {
      const area = sameMetroArea([a.lat, a.lng], [b.lat, b.lng]) ?? "도시철도";
      return `${removeSuffix(area, "권")} ${1 + (route % (SUBWAY_LINES[area] ?? 1))}호선`;
    }
  }
}

const fare = (s: Service, rideKm: number): number => pyRound((s.base_fare + s.fare_per_km * rideKm) / 100) * 100;

function stopCount(mode: Mode, rideKm: number): number | null {
  const spacing = STOP_SPACING_KM[mode];
  return spacing ? Math.max(1, pyRound(rideKm / spacing)) : null;
}

/** Next `count` timetable departures at or after `after`, inside service hours and the travel window. */
function departures(s: Service, route: number, after: Instant, c: Constraints, count: number): Instant[] {
  const headway = s.headway_min * MINUTE;
  const offset = (route % s.headway_min) * MINUTE;
  const out: Instant[] = [];
  let day = kstDay(after);
  for (let n = 0; n < SEARCH_DAYS; n++) {
    let t = atKst(day, s.first) + offset;
    const lower = Math.max(after, atKst(day, Math.max(s.first, c.day_start)));
    const closes = atKst(day, Math.min(s.last, c.day_end));
    if (t < lower) t += headway * Math.ceil((lower - t) / headway);
    while (t <= closes && out.length < count) {
      out.push(t);
      t += headway;
    }
    if (out.length === count) break;
    day += 1;
  }
  return out;
}

export class MockProvider implements RouteProvider {
  readonly name = "mock";

  constructor(
    private readonly departuresPerService = 3,
    private readonly covered: Covered | null = null,
  ) {}

  async search(query: RouteQuery): Promise<Itinerary[]> {
    const { origin: o, destination: d, constraints: c } = query;
    const after = query.depart;
    const km = distanceKm(o, d);
    const results: Itinerary[] = [];

    const walkM = pyRound(km * 1000 * 1.2);
    if (walkM <= c.max_walk_m) results.push(itinerary(this.name, [walk(o, d, after, walkM)]));

    if (o.tags.includes("island") !== d.tags.includes("island")) return results; // 바다를 건너는 건 여객선(노선망 제공자)의 몫
    for (const s of SERVICES) {
      if (!c.allowed_modes.includes(s.mode) || !(s.min_km <= km && km <= s.max_km)) continue;
      if (s.mode === "subway" && !sameMetroArea([o.lat, o.lng], [d.lat, d.lng])) continue;
      if (this.covered && this.covered(o, d, s.mode)) continue;
      if (s.hop_km && km * s.detour > s.hop_km * 1.2) results.push(...this.relay(s, o, d, after, c));
      else results.push(...this.direct(s, o, d, after, c));
    }
    return results;
  }

  private direct(s: Service, o: Place, d: Place, after: Instant, c: Constraints): Itinerary[] {
    const board = stop(o, d, s);
    const alight = stop(d, o, s);
    const rideKm = distanceKm(board, alight) * s.detour;
    const ride = ceilMinutes((rideKm / s.speed_kmh) * 60 + 2);
    const walkMs = ceilMinutes(s.access_walk_m / WALK_M_PER_MIN);
    const buffer = BOARDING_BUFFER_MIN * MINUTE;
    const route = seed(s.mode, key(o), key(d));
    return departures(s, route, after + walkMs + buffer, c, this.departuresPerService).map((dep) => {
      const rideLeg = leg({
        mode: s.mode,
        line: lineName(s, o, d, route),
        origin: board,
        destination: alight,
        depart: dep,
        arrive: dep + ride,
        distance_m: pyRound(rideKm * 1000),
        fare_krw: fare(s, rideKm),
        stop_count: stopCount(s.mode, rideKm),
        path: [
          [board.lat, board.lng],
          [alight.lat, alight.lng],
        ],
        timing: "synthetic",
      });
      return itinerary(this.name, [
        walk(o, board, dep - walkMs - buffer, s.access_walk_m),
        rideLeg,
        walk(alight, d, rideLeg.arrive + 2 * MINUTE, s.access_walk_m),
      ]);
    });
  }

  /** Chain short city-bus hops across municipal borders (시내버스 릴레이). */
  private relay(s: Service, o: Place, d: Place, after: Instant, c: Constraints): Itinerary[] {
    const hopKm = s.hop_km!;
    const hops = Math.ceil((distanceKm(o, d) * s.detour) / hopKm);
    const stops = [stop(o, d, s)];
    for (let k = 1; k < hops; k++) {
      const [lat, lng] = lerp(o, d, k / hops);
      stops.push(place(`${o.name}~${d.name} 환승정류장 ${k}`, lat, lng));
    }
    stops.push(stop(d, o, s));

    const gap = Math.max(BOARDING_BUFFER_MIN, c.min_transfer_minutes) * MINUTE;
    const walkMs = ceilMinutes(s.access_walk_m / WALK_M_PER_MIN);
    const out: Itinerary[] = [];
    let start = after;
    for (let n = 0; n < RELAY_VARIANTS; n++) {
      const it = this.relayOnce(s, o, d, stops, start, c, gap);
      if (it === null) break;
      out.push(it);
      // 첫 버스 바로 다음 차를 타는 변형
      start = transitLegs(it)[0].depart - walkMs - gap + MINUTE;
    }
    return out;
  }

  private relayOnce(s: Service, o: Place, d: Place, stops: Place[], after: Instant, c: Constraints, gap: number): Itinerary | null {
    const walkMs = ceilMinutes(s.access_walk_m / WALK_M_PER_MIN);
    let ready = after + walkMs + gap;
    const deadline = after + SEARCH_DAYS * DAY_MS;
    const rides: Leg[] = [];
    for (const [a, b] of pairwise(stops)) {
      const route = seed(s.mode, key(a), key(b));
      const hop: Service = { ...s, headway_min: s.headway_min + (route % 30) };
      const rideKm = distanceKm(a, b) * s.detour;
      const ride = ceilMinutes((rideKm / s.speed_kmh) * 60 + 1);
      let dep: Instant | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const deps = departures(hop, route, ready, c, 1);
        if (!deps.length || deps[0] > deadline) return null;
        if (deps[0] + ride <= atKst(kstDay(deps[0]), c.day_end)) {
          dep = deps[0];
          break;
        }
        // 막차가 이동 가능 시간 안에 도착하지 못하면 환승지에서 자고 다음 날 첫차
        ready = atKst(kstDay(deps[0]) + 1, c.day_start);
      }
      if (dep === null) return null;
      rides.push(
        leg({
          mode: s.mode,
          line: lineName(hop, a, b, route),
          origin: a,
          destination: b,
          depart: dep,
          arrive: dep + ride,
          distance_m: pyRound(rideKm * 1000),
          fare_krw: s.base_fare,
          stop_count: stopCount(s.mode, rideKm),
          path: [
            [a.lat, a.lng],
            [b.lat, b.lng],
          ],
          timing: "synthetic",
        }),
      );
      ready = rides[rides.length - 1].arrive + gap;
    }
    return itinerary(this.name, [
      walk(o, stops[0], rides[0].depart - walkMs - gap, s.access_walk_m),
      ...rides,
      walk(stops[stops.length - 1], d, rides[rides.length - 1].arrive + 2 * MINUTE, s.access_walk_m),
    ]);
  }
}
