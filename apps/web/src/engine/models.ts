// Domain model shared by providers, the planner and the UI. Internally every time is an epoch-ms
// Instant; `toJson`/`fromJson` convert to the plan format stored on the device (ISO strings plus
// derived fields), which is the same format the earlier server API produced.

import { pyRound, unique } from "./pymath";
import {
  type Instant,
  type TimeOfDay,
  kstDay,
  parseIso,
  parseTimeOfDay,
  timeOfDayText,
  toIso,
} from "./time";

export const MODES = [
  "walk",
  "city_bus", // 시내버스 (간선·지선·좌석·광역 포함)
  "village_bus", // 마을버스
  "intercity_bus", // 시외버스
  "express_bus", // 고속버스
  "subway", // 도시철도·광역전철
  "train_high_speed", // KTX·SRT·KTX-이음
  "train_normal", // ITX·무궁화·누리로
  "ferry",
  "flight",
  "taxi",
] as const;
export type Mode = (typeof MODES)[number];

export const TRANSIT_MODES: readonly Mode[] = MODES.filter((m) => m !== "walk" && m !== "taxi" && m !== "flight");

/** Where a leg's clock times come from — the UI shows it so nobody trusts a guess. */
export type Timing = "scheduled" | "estimated" | "synthetic";
const TIMING_RANK: Record<Timing, number> = { scheduled: 0, estimated: 1, synthetic: 2 };

export function weakestTiming(timings: Timing[]): Timing {
  let worst: Timing | null = null;
  for (const t of timings) if (worst === null || TIMING_RANK[t] > TIMING_RANK[worst]) worst = t;
  return worst ?? "estimated";
}

export type LatLng = [number, number];

export interface Place {
  name: string;
  lat: number;
  lng: number;
  region: string | null;
  tags: string[];
}

export const place = (name: string, lat: number, lng: number, region: string | null = null, tags: string[] = []): Place => ({
  name,
  lat,
  lng,
  region,
  tags,
});

export interface Leg {
  mode: Mode;
  line: string | null;
  /** 편 식별자 (예: 열차번호) — 결행 제외·실시간 조회용 */
  trip_ref: string | null;
  origin: Place;
  destination: Place;
  depart: Instant;
  arrive: Instant;
  distance_m: number;
  fare_krw: number | null;
  stop_count: number | null;
  path: LatLng[];
  timing: Timing;
  /** path follows real roads/footpaths/track (otherwise straight lines between stops) */
  shaped: boolean;
}

export function leg(fields: Pick<Leg, "mode" | "origin" | "destination" | "depart" | "arrive"> & Partial<Leg>): Leg {
  return {
    line: null,
    trip_ref: null,
    distance_m: 0,
    fare_krw: null,
    stop_count: null,
    path: [],
    timing: "estimated",
    shaped: false,
    ...fields,
  };
}

export interface Itinerary {
  id: string;
  provider: string;
  legs: Leg[];
  /** 제공자가 계산한 총요금 (환승 할인 반영). 없으면 구간 요금의 합 */
  quoted_fare_krw: number | null;
  notes: string[];
}

export function newId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "").slice(0, 12);
  return Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

export const itinerary = (provider: string, legs: Leg[], extra: Partial<Itinerary> = {}): Itinerary => ({
  id: newId(),
  provider,
  legs,
  quoted_fare_krw: null,
  notes: [],
  ...extra,
});

export const transitLegs = (it: Itinerary): Leg[] => it.legs.filter((l) => l.mode !== "walk");
export const departOf = (it: Itinerary): Instant => it.legs[0].depart;
export const arriveOf = (it: Itinerary): Instant => it.legs[it.legs.length - 1].arrive;
export const durationMin = (it: Itinerary): number => pyRound((arriveOf(it) - departOf(it)) / 60_000);
export const transfersOf = (it: Itinerary): number => Math.max(0, transitLegs(it).length - 1);
export const walkMeters = (it: Itinerary): number =>
  it.legs.reduce((sum, l) => sum + (l.mode === "walk" ? l.distance_m : 0), 0);
export const modesOf = (it: Itinerary): Mode[] => unique(transitLegs(it).map((l) => l.mode));
export const overnightsOf = (it: Itinerary): number => kstDay(arriveOf(it)) - kstDay(departOf(it));
/** The least reliable timing among the rides (walking alone counts as estimated). */
export const timingOf = (it: Itinerary): Timing => weakestTiming(transitLegs(it).map((l) => l.timing));

export function fareOf(it: Itinerary): number | null {
  if (it.quoted_fare_krw !== null) return it.quoted_fare_krw;
  let sum = 0;
  for (const l of transitLegs(it)) {
    if (l.fare_krw === null) return null;
    sum += l.fare_krw;
  }
  return sum;
}

/** Route identity ignoring departure time — successive departures of the same lines share it. */
export const signature = (it: Itinerary): string =>
  transitLegs(it)
    .map((l) => `${l.mode}\u0000${l.line ?? "\u0001"}`)
    .join("\u0002");

export interface Constraints {
  allowed_modes: Mode[];
  /** 도보 구간 하나의 최대 거리 */
  max_walk_m: number;
  /** 구간당 최대 환승 횟수 */
  max_transfers: number | null;
  /** 구간당 최대 소요 시간 */
  max_segment_minutes: number | null;
  /** 환승 최소 여유 시간 */
  min_transfer_minutes: number;
  day_start: TimeOfDay;
  day_end: TimeOfDay;
}

export const constraints = (fields: Partial<Constraints> = {}): Constraints => ({
  allowed_modes: [...TRANSIT_MODES],
  max_walk_m: 1500,
  max_transfers: null,
  max_segment_minutes: null,
  min_transfer_minutes: 5,
  day_start: 7 * 60,
  day_end: 22 * 60,
  ...fields,
});

export interface TripRequest {
  title: string | null;
  theme_id: string | null;
  preset_id: string | null;
  start: Place;
  /** 비우면 마지막 경유지에서 종료 */
  end: Place | null;
  round_trip: boolean;
  waypoints: Place[];
  /** 경유지 방문 순서를 최적화 */
  optimize_order: boolean;
  depart: Instant;
  constraints: Constraints;
  /** 경유지마다 머무는 시간 */
  stay_minutes: number;
  backups_per_segment: number;
}

export type SegmentStatus = "planned" | "done" | "unreachable";

export interface Segment {
  index: number;
  origin: Place;
  destination: Place;
  earliest_depart: Instant;
  primary: Itinerary | null;
  backups: Itinerary[];
  status: SegmentStatus;
  overnight_before: boolean;
  notes: string[];
}

export type Disruption = "missed" | "cancelled" | "delayed" | "closed" | "manual";

export interface ReplanRequest {
  current: Place;
  now: Instant;
  next_segment_index: number;
  disruption: Disruption;
  /** 이용 불가 대상: 노선명(운휴), 편명(열차번호), '노선@HH:MM'(버스 한 운행편 결행) */
  exclude_lines: string[];
  skip_waypoints: string[];
  constraints: Constraints | null;
  note: string | null;
}

export interface ReplanRecord {
  version: number;
  at: Instant;
  disruption: Disruption;
  from_segment: number;
  note: string | null;
}

export interface Plan {
  id: string;
  version: number;
  created_at: Instant;
  request: TripRequest;
  segments: Segment[];
  history: ReplanRecord[];
  /** 재계획 때 이용 불가로 지정한 노선·편 (이후 재계획·백업 전환에도 계속 뺀다) */
  excluded: string[];
}

// --- input limits ------------------------------------------------------------------------------
// The planner runs on the traveller's device now, but a pasted or corrupted plan should still fail
// with a clear message instead of freezing the page.
export const MAX_WAYPOINTS = 30;
export const MAX_SEGMENTS = 40;
export const MAX_PATH_POINTS = 5000;

export class ValidationError extends Error {}

function check(ok: boolean, message: string): void {
  if (!ok) throw new ValidationError(message);
}

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const str = (x: unknown): string | null => (typeof x === "string" ? x : null);
const nullableNumber = (x: unknown): number | null => (finite(x) ? x : null);

function instant(value: unknown, field: string): Instant {
  check(typeof value === "string", `${field}: 날짜가 필요합니다`);
  let t: Instant;
  try {
    t = parseIso(value as string);
  } catch {
    throw new ValidationError(`${field}: 날짜 형식이 올바르지 않습니다`);
  }
  const year = new Date(t).getUTCFullYear();
  check(year >= 2000 && year <= 2100, `${field}: 날짜는 2000년부터 2100년 사이여야 합니다`);
  return t;
}

// --- JSON (the stored plan format) ------------------------------------------------------------

type Json = Record<string, unknown>;

export function placeFromJson(raw: unknown, field = "place"): Place {
  const p = (raw ?? {}) as Json;
  check(typeof p.name === "string" && p.name.length <= 200, `${field}: 이름이 올바르지 않습니다`);
  check(finite(p.lat) && Math.abs(p.lat as number) <= 90, `${field}: 위도가 올바르지 않습니다`);
  check(finite(p.lng) && Math.abs(p.lng as number) <= 180, `${field}: 경도가 올바르지 않습니다`);
  const tags = Array.isArray(p.tags) ? p.tags.filter((t): t is string => typeof t === "string").slice(0, 20) : [];
  return place(p.name as string, p.lat as number, p.lng as number, str(p.region), tags);
}

export const placeToJson = (p: Place) => ({ name: p.name, lat: p.lat, lng: p.lng, region: p.region, tags: p.tags });

function pathFromJson(raw: unknown): LatLng[] {
  if (!Array.isArray(raw)) return [];
  check(raw.length <= MAX_PATH_POINTS, "경로선 점이 너무 많습니다");
  return raw.filter((p): p is LatLng => Array.isArray(p) && finite(p[0]) && finite(p[1])).map(([a, b]) => [a, b]);
}

export function legToJson(l: Leg) {
  return {
    mode: l.mode,
    line: l.line,
    trip_ref: l.trip_ref,
    origin: placeToJson(l.origin),
    destination: placeToJson(l.destination),
    depart_at: toIso(l.depart),
    arrive_at: toIso(l.arrive),
    distance_m: l.distance_m,
    fare_krw: l.fare_krw,
    stop_count: l.stop_count,
    path: l.path,
    timing: l.timing,
    shaped: l.shaped,
    duration_min: pyRound((l.arrive - l.depart) / 60_000),
  };
}

function legFromJson(raw: unknown): Leg {
  const l = (raw ?? {}) as Json;
  check(MODES.includes(l.mode as Mode), "알 수 없는 이동수단입니다");
  return {
    mode: l.mode as Mode,
    line: str(l.line),
    trip_ref: str(l.trip_ref),
    origin: placeFromJson(l.origin, "origin"),
    destination: placeFromJson(l.destination, "destination"),
    depart: instant(l.depart_at, "depart_at"),
    arrive: instant(l.arrive_at, "arrive_at"),
    distance_m: finite(l.distance_m) ? l.distance_m : 0,
    fare_krw: nullableNumber(l.fare_krw),
    stop_count: nullableNumber(l.stop_count),
    path: pathFromJson(l.path),
    timing: (["scheduled", "estimated", "synthetic"] as const).includes(l.timing as Timing) ? (l.timing as Timing) : "estimated",
    shaped: l.shaped === true,
  };
}

export function itineraryToJson(it: Itinerary) {
  return {
    id: it.id,
    provider: it.provider,
    legs: it.legs.map(legToJson),
    quoted_fare_krw: it.quoted_fare_krw,
    notes: it.notes,
    depart_at: toIso(departOf(it)),
    arrive_at: toIso(arriveOf(it)),
    duration_min: durationMin(it),
    transfers: transfersOf(it),
    walk_m: walkMeters(it),
    fare_krw: fareOf(it),
    modes: modesOf(it),
    overnights: overnightsOf(it),
    timing: timingOf(it),
  };
}

function itineraryFromJson(raw: unknown): Itinerary {
  const it = (raw ?? {}) as Json;
  check(Array.isArray(it.legs) && it.legs.length >= 1 && it.legs.length <= 60, "경로 구간이 올바르지 않습니다");
  return {
    id: typeof it.id === "string" ? it.id : newId(),
    provider: typeof it.provider === "string" ? it.provider : "unknown",
    legs: (it.legs as unknown[]).map(legFromJson),
    quoted_fare_krw: nullableNumber(it.quoted_fare_krw),
    notes: Array.isArray(it.notes) ? it.notes.filter((n): n is string => typeof n === "string") : [],
  };
}

export function constraintsToJson(c: Constraints) {
  return { ...c, day_start: timeOfDayText(c.day_start), day_end: timeOfDayText(c.day_end) };
}

export function constraintsFromJson(raw: unknown): Constraints {
  const c = (raw ?? {}) as Json;
  const base = constraints();
  const int = (x: unknown, lo: number, hi: number, field: string, fallback: number) => {
    if (x === undefined) return fallback;
    check(finite(x) && Number.isInteger(x) && x >= lo && x <= hi, `${field}: ${lo}~${hi} 사이여야 합니다`);
    return x as number;
  };
  const optInt = (x: unknown, lo: number, hi: number, field: string) =>
    x === null || x === undefined ? null : int(x, lo, hi, field, 0);
  const modes = Array.isArray(c.allowed_modes)
    ? unique(c.allowed_modes.filter((m): m is Mode => MODES.includes(m as Mode)))
    : base.allowed_modes;
  const tod = (x: unknown, fallback: TimeOfDay, field: string) => {
    if (x === undefined) return fallback;
    try {
      return parseTimeOfDay(String(x));
    } catch {
      throw new ValidationError(`${field}: 시각 형식이 올바르지 않습니다`);
    }
  };
  const out: Constraints = {
    allowed_modes: modes,
    max_walk_m: int(c.max_walk_m, 0, 20_000, "max_walk_m", base.max_walk_m),
    max_transfers: optInt(c.max_transfers, 0, 10, "max_transfers"),
    max_segment_minutes: optInt(c.max_segment_minutes, 1, 7 * 24 * 60, "max_segment_minutes"),
    min_transfer_minutes: int(c.min_transfer_minutes, 0, 240, "min_transfer_minutes", base.min_transfer_minutes),
    day_start: tod(c.day_start, base.day_start, "day_start"),
    day_end: tod(c.day_end, base.day_end, "day_end"),
  };
  check(out.day_start < out.day_end, "하루 이동 시작 시각이 종료 시각보다 빨라야 합니다");
  return out;
}

export function tripToJson(r: TripRequest) {
  return {
    title: r.title,
    theme_id: r.theme_id,
    preset_id: r.preset_id,
    start: placeToJson(r.start),
    end: r.end ? placeToJson(r.end) : null,
    round_trip: r.round_trip,
    waypoints: r.waypoints.map(placeToJson),
    optimize_order: r.optimize_order,
    depart_at: toIso(r.depart),
    constraints: constraintsToJson(r.constraints),
    stay_minutes: r.stay_minutes,
    backups_per_segment: r.backups_per_segment,
  };
}

export function tripFromJson(raw: unknown): TripRequest {
  const r = (raw ?? {}) as Json;
  const short = (x: unknown, max: number, field: string) => {
    const s = str(x);
    check(s === null || s.length <= max, `${field}: ${max}자 이하여야 합니다`);
    return s;
  };
  const waypoints = Array.isArray(r.waypoints) ? r.waypoints : [];
  check(waypoints.length <= MAX_WAYPOINTS, `경유지는 ${MAX_WAYPOINTS}곳까지 넣을 수 있습니다`);
  const stay = r.stay_minutes === undefined ? 60 : r.stay_minutes;
  check(finite(stay) && Number.isInteger(stay) && stay >= 0 && stay <= 24 * 60, "stay_minutes: 0~1440 사이여야 합니다");
  const backups = r.backups_per_segment === undefined ? 2 : r.backups_per_segment;
  check(finite(backups) && Number.isInteger(backups) && backups >= 0 && backups <= 5, "backups_per_segment: 0~5 사이여야 합니다");
  return {
    title: short(r.title, 100, "title"),
    theme_id: short(r.theme_id, 50, "theme_id"),
    preset_id: short(r.preset_id, 50, "preset_id"),
    start: placeFromJson(r.start, "start"),
    end: r.end ? placeFromJson(r.end, "end") : null,
    round_trip: r.round_trip === true,
    waypoints: waypoints.map((w, i) => placeFromJson(w, `waypoints[${i}]`)),
    optimize_order: r.optimize_order !== false,
    depart: instant(r.depart_at, "depart_at"),
    constraints: constraintsFromJson(r.constraints),
    stay_minutes: stay as number,
    backups_per_segment: backups as number,
  };
}

export function segmentToJson(s: Segment) {
  return {
    index: s.index,
    origin: placeToJson(s.origin),
    destination: placeToJson(s.destination),
    earliest_depart_at: toIso(s.earliest_depart),
    primary: s.primary ? itineraryToJson(s.primary) : null,
    backups: s.backups.map(itineraryToJson),
    status: s.status,
    overnight_before: s.overnight_before,
    notes: s.notes,
  };
}

function segmentFromJson(raw: unknown): Segment {
  const s = (raw ?? {}) as Json;
  const backups = Array.isArray(s.backups) ? s.backups : [];
  check(backups.length <= 5, "백업 경로가 너무 많습니다");
  return {
    index: finite(s.index) ? s.index : 0,
    origin: placeFromJson(s.origin, "origin"),
    destination: placeFromJson(s.destination, "destination"),
    earliest_depart: instant(s.earliest_depart_at, "earliest_depart_at"),
    primary: s.primary ? itineraryFromJson(s.primary) : null,
    backups: backups.map(itineraryFromJson),
    status: (["planned", "done", "unreachable"] as const).includes(s.status as SegmentStatus) ? (s.status as SegmentStatus) : "planned",
    overnight_before: s.overnight_before === true,
    notes: Array.isArray(s.notes) ? s.notes.filter((n): n is string => typeof n === "string") : [],
  };
}

export const DISRUPTIONS: readonly Disruption[] = ["missed", "cancelled", "delayed", "closed", "manual"];

export function replanFromJson(raw: unknown): ReplanRequest {
  const r = (raw ?? {}) as Json;
  const strings = (x: unknown, max: number, field: string) => {
    const list = Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : [];
    check(list.length <= max, `${field}: ${max}개까지 넣을 수 있습니다`);
    return list;
  };
  check(finite(r.next_segment_index) && Number.isInteger(r.next_segment_index) && (r.next_segment_index as number) >= 0, "next_segment_index가 올바르지 않습니다");
  const note = str(r.note);
  check(note === null || note.length <= 500, "note: 500자 이하여야 합니다");
  return {
    current: placeFromJson(r.current, "current"),
    now: instant(r.now, "now"),
    next_segment_index: r.next_segment_index as number,
    disruption: DISRUPTIONS.includes(r.disruption as Disruption) ? (r.disruption as Disruption) : "manual",
    exclude_lines: strings(r.exclude_lines, 50, "exclude_lines"),
    skip_waypoints: strings(r.skip_waypoints, MAX_WAYPOINTS, "skip_waypoints"),
    constraints: r.constraints ? constraintsFromJson(r.constraints) : null,
    note,
  };
}

export function planToJson(p: Plan) {
  const primaries = p.segments.flatMap((s) => (s.primary ? [s.primary] : []));
  return {
    id: p.id,
    version: p.version,
    created_at: toIso(p.created_at),
    request: tripToJson(p.request),
    segments: p.segments.map(segmentToJson),
    history: p.history.map((h) => ({ ...h, at: toIso(h.at) })),
    excluded: p.excluded,
    arrive_at: primaries.length ? toIso(arriveOf(primaries[primaries.length - 1])) : null,
    total_fare_krw: primaries.reduce((sum, it) => sum + (fareOf(it) ?? 0), 0),
    warnings: p.segments
      .filter((s) => s.status === "unreachable")
      .map((s) => `${s.origin.name} → ${s.destination.name}: 제약 조건을 만족하는 경로가 없습니다`),
  };
}

export function planFromJson(raw: unknown): Plan {
  const p = (raw ?? {}) as Json;
  const segments = Array.isArray(p.segments) ? p.segments : [];
  check(segments.length <= MAX_SEGMENTS, `구간은 ${MAX_SEGMENTS}개까지입니다`);
  const history = Array.isArray(p.history) ? p.history.slice(-500) : [];
  return {
    id: typeof p.id === "string" ? p.id : newId(),
    version: finite(p.version) ? p.version : 1,
    created_at: instant(p.created_at, "created_at"),
    request: tripFromJson(p.request),
    segments: segments.map(segmentFromJson),
    history: history.map((h) => {
      const r = (h ?? {}) as Json;
      return {
        version: finite(r.version) ? r.version : 0,
        at: instant(r.at, "history.at"),
        disruption: DISRUPTIONS.includes(r.disruption as Disruption) ? (r.disruption as Disruption) : "manual",
        from_segment: finite(r.from_segment) ? r.from_segment : 0,
        note: str(r.note),
      };
    }),
    excluded: Array.isArray(p.excluded) ? p.excluded.filter((x): x is string => typeof x === "string").slice(0, 200) : [],
  };
}

export type PlanJson = ReturnType<typeof planToJson>;
export type ItineraryJson = ReturnType<typeof itineraryToJson>;
