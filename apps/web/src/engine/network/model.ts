// Static transit network: stations/terminals (nodes) and the services that run between them.
//
// Topology comes from real lines (철도 노선·정차역, 제주 간선버스, 연안여객 항로). Clock times come from a
// timetable source — public timetables (TAGO) when a key is configured, otherwise a deterministic
// synthetic timetable built from each service's headway and speed.

import { type Mode, type Place, place } from "../models";
import type { TimeOfDay } from "../time";

export type NodeKind = "rail" | "bus" | "port" | "stop"; // 철도역 · 고속/시외버스터미널 · 여객선터미널 · 주요 정류장

export interface Node {
  id: string;
  name: string;
  kind: NodeKind;
  lat: number;
  lng: number;
  /** 이 노드로 "도착한 것으로 치는" 지명 사전 도시들 */
  cities: string[];
  /** TAGO 역·터미널 이름 (비우면 표시 이름 기준으로 찾음) */
  tago_names: string[];
  /** 고속버스 운행 터미널 */
  express: boolean;
  /** 시외버스 운행 터미널 */
  intercity: boolean;
  /** 고속버스 거점 (서울·부산·대구·광주·대전·인천) */
  hub: boolean;
}

export const node = (
  id: string,
  name: string,
  kind: NodeKind,
  lat: number,
  lng: number,
  cities: string[] = [],
  extra: Partial<Node> = {},
): Node => ({ id, name, kind, lat, lng, cities, tago_names: [], express: false, intercity: true, hub: false, ...extra });

export const nodePlace = (n: Node): Place => place(n.name, n.lat, n.lng, null, [n.kind]);

/** One direction of a stopping pattern. Every run of the service calls at every stop. */
export interface Service {
  /** "ktx-gyeongbu:down" — the part before ':' identifies the line */
  id: string;
  line_id: string;
  mode: Mode;
  /** 표시용 노선명 (KTX, 무궁화호, 202번, 목포→제주 여객선 …) */
  line: string;
  /** node ids, in travel order */
  stops: string[];
  /** 정차 시간을 뺀 평균 운행 속도 */
  speed_kmh: number;
  /** 실제 운행 거리 / 직선 거리 */
  detour: number;
  dwell_min: number;
  headway_min: number;
  /** 첫 정류장 출발 기준 첫차·막차 */
  first: TimeOfDay;
  last: TimeOfDay;
  /** 고정 출발 시각 (여객선 등). 있으면 headway 대신 사용 */
  departures: TimeOfDay[];
  fare_base: number;
  fare_per_km: number;
  /** 시내버스 균일 요금 */
  flat_fare: number | null;
  /** 열차번호 접두어 ("KTX" → "KTX 101") */
  trip_prefix: string | null;
  number_base: number;
  tags: string[];
}

export type ServiceFields = Pick<Service, "id" | "mode" | "line" | "stops" | "speed_kmh"> & Partial<Omit<Service, "line_id">>;

export const service = (f: ServiceFields): Service => ({
  detour: 1.25,
  dwell_min: 2.0,
  headway_min: 60,
  first: 6 * 60,
  last: 21 * 60,
  departures: [],
  fare_base: 0,
  fare_per_km: 0,
  flat_fare: null,
  trip_prefix: null,
  number_base: 100,
  tags: [],
  ...f,
  line_id: f.id.split(":", 1)[0],
});

/** Boarding `service` at stop index `i` and alighting at stop index `j` (i < j). */
export interface Ride {
  service: Service;
  i: number;
  j: number;
}

export const boardOf = (r: Ride): string => r.service.stops[r.i];
export const alightOf = (r: Ride): string => r.service.stops[r.j];
