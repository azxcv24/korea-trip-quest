// Network graph: how a place reaches stations, transfers between them, and candidate ride chains.
//
// Path search here is time-independent (estimated minutes only). It proposes a handful of distinct
// ride chains — "KTX 서울→대전, then 무궁화 대전→전주" — and the provider then fits each chain to a
// timetable. Keeping the two apart lets the same topology run on synthetic or real (TAGO) times.

import { CITY_TAG, PLACES } from "../gazetteer";
import { haversineKm } from "../geo";
import { type Constraints, type LatLng, type Mode, type Place, constraints } from "../models";
import { combinations, pairwise, pyRound } from "../pymath";
import { buildNodesAndServices } from "./data";
import { type Node, type Ride, type Service, alightOf, boardOf } from "./model";
import { type PathKind, RealPaths } from "./paths";
import { sameMetroArea } from "./regions";

export const WALK_M_PER_MIN = 75;
export const WALK_DETOUR = 1.25; // 걷는 거리 / 직선 거리
const AT_NODE_KM = 0.15; // 이만큼 가까우면 역·정류장 "앞"으로 본다
const CITY_MATCH_KM = 5.0; // 도시 단위 경유지로 인정하는 지명 사전 좌표와의 거리
const TRANSFER_RADIUS_KM = 3.0; // 다른 도시라도 이만큼 가까우면 환승 후보
const LOCAL_TRANSIT_MAX_KM = 25.0; // 역·터미널까지 시내 교통으로 이어 줄 최대 거리
const TRANSFER_PENALTY_MIN = 15.0;
const MAX_WAIT_PENALTY_MIN = 45.0;
const DETOUR_FACTOR = 1.6;
const CITY_PREFERENCE_MIN_PER_KM = 2.0; // 도시 단위 경유지: 도심에서 먼 역·터미널에 붙는 가상 비용
const CITY_PREFERENCE_CAP_MIN = 30.0;
const DETOUR_SLACK_MIN = 60.0;
const MAX_POPS = 40_000;

/**
 * Getting between a place (or node) and a node without the network's own services.
 *
 * `mode` null means no movement is needed: the place *is* that node's city or stands at it.
 * Otherwise it is a walk, or an estimated city bus / subway hop whose exact route is unknown.
 * With `mode` null, `minutes` is only a ranking preference (도심에서 먼 역), never clock time.
 */
export interface Link {
  node: Node;
  mode: Mode | null;
  distance_m: number;
  minutes: number;
}

/** Moving between two nodes mid-journey (서울역 → 동서울터미널, 목포역 → 목포항). */
export interface Transfer {
  kind: "transfer";
  origin: Node;
  destination: Node;
  mode: Mode;
  distance_m: number;
  minutes: number;
  /** 실제 보행 경로 (있으면) */
  path: LatLng[];
}

export type Step = (Ride & { kind?: undefined }) | Transfer;
export const isTransfer = (s: Step): s is Transfer => s.kind === "transfer";

const RAIL_MODES = new Set<Mode>(["train_high_speed", "train_normal"]);
const ROAD_MODES = new Set<Mode>(["express_bus", "intercity_bus", "city_bus"]);

export const pathKind = (mode: Mode): PathKind | null =>
  RAIL_MODES.has(mode) ? "rail" : ROAD_MODES.has(mode) ? "road" : null;

export interface Candidate {
  start: Link;
  steps: Step[];
  end: Link;
  est_minutes: number;
}

export const candidateRides = (c: Candidate): Ride[] => c.steps.filter((s): s is Ride => !isTransfer(s));

/** Mode and minutes for an unscheduled city hop, if the constraints allow one. */
export function localHop(a: LatLng, b: LatLng, km: number, c: Constraints): [Mode, number] | null {
  if (km <= c.max_walk_m / 1000 / WALK_DETOUR) return ["walk", (km * 1000 * WALK_DETOUR) / WALK_M_PER_MIN];
  if (km > LOCAL_TRANSIT_MAX_KM) return null;
  if (c.allowed_modes.includes("subway") && sameMetroArea(a, b)) return ["subway", 10 + ((km * 1.25) / 32) * 60];
  if (c.allowed_modes.includes("city_bus")) return ["city_bus", 10 + ((km * 1.35) / 20) * 60];
  return null;
}

interface Label {
  node: string;
  rides: number;
  steps: Step[];
  start: Link;
  lastLine: string;
  visited: ReadonlySet<string>;
  afterTransfer: boolean;
  /** 정해지면 완성된 경로 */
  end: Link | null;
}

/** Binary min-heap ordered by (cost, insertion order) — the same order as Python's heapq with a tie counter. */
class Heap<T> {
  private items: [number, number, T][] = [];
  private counter = 0;

  get size(): number {
    return this.items.length;
  }

  push(cost: number, value: T): void {
    const items = this.items;
    items.push([cost, this.counter++, value]);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }

  pop(): [number, T] {
    const items = this.items;
    const top = items[0];
    const last = items.pop()!;
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && this.less(items[l], items[m])) m = l;
        if (r < items.length && this.less(items[r], items[m])) m = r;
        if (m === i) break;
        [items[i], items[m]] = [items[m], items[i]];
        i = m;
      }
    }
    return [top[0], top[2]];
  }

  private less(a: [number, number, T], b: [number, number, T]): boolean {
    return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  }
}

type Hop = [LatLng[], boolean]; // 지도에 그릴 선, 실제 선로·도로 모양인지

export class Network {
  readonly nodes: Map<string, Node>;
  readonly paths: RealPaths;
  readonly services: Service[];
  readonly cities: ReadonlyMap<string, Place>;
  readonly modes: ReadonlySet<Mode>;
  readonly byCity = new Map<string, Node[]>();
  readonly ridesFrom = new Map<string, Ride[]>();
  private readonly depOffset = new Map<string, number[]>();
  private readonly trackKm = new Map<string, number[]>();
  private readonly hops = new Map<string, Hop[]>();
  private neighbourCache: Map<string, [Node, number][]> | null = null;

  constructor(nodes: Node[], services: Service[], cities: ReadonlyMap<string, Place>, paths?: RealPaths) {
    this.nodes = new Map(nodes.map((n) => [n.id, n]));
    this.paths = paths ?? new RealPaths();
    this.services = services;
    this.cities = cities;
    this.modes = new Set(services.map((s) => s.mode));
    for (const n of nodes) {
      for (const city of n.cities) {
        const list = this.byCity.get(city);
        if (list) list.push(n);
        else this.byCity.set(city, [n]);
      }
    }
    for (const s of services) {
      const missing = s.stops.filter((stop) => !this.nodes.has(stop));
      if (missing.length) throw new Error(`${s.id}: unknown stops ${missing.join(", ")}`);
      const kind = pathKind(s.mode);
      const dep = [0.0];
      const km = [0.0];
      const hops: Hop[] = [];
      for (const [a, b] of pairwise(s.stops)) {
        const real = kind ? this.paths.get(kind, a, b) : null;
        let d: number;
        let hop: Hop;
        if (real !== null) {
          d = real.km;
          hop = [real.path, true];
        } else {
          const na = this.nodes.get(a)!;
          const nb = this.nodes.get(b)!;
          d = Network.km(na, nb) * s.detour;
          hop = [
            [
              [na.lat, na.lng],
              [nb.lat, nb.lng],
            ],
            false,
          ];
        }
        km.push(km[km.length - 1] + d);
        dep.push(dep[dep.length - 1] + (d / s.speed_kmh) * 60 + s.dwell_min);
        hops.push(hop);
      }
      this.depOffset.set(s.id, dep);
      this.trackKm.set(s.id, km);
      this.hops.set(s.id, hops);
      for (let i = 0; i < s.stops.length - 1; i++) {
        let list = this.ridesFrom.get(s.stops[i]);
        if (!list) this.ridesFrom.set(s.stops[i], (list = []));
        for (let j = i + 1; j < s.stops.length; j++) list.push({ service: s, i, j });
      }
    }
  }

  // --- geometry & timing -------------------------------------------------------------------
  static km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    return haversineKm(a.lat, a.lng, b.lat, b.lng);
  }

  node(id: string): Node {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`unknown node ${id}`);
    return n;
  }

  /** Minutes after the run leaves its first stop until it leaves the boarding stop. */
  departOffset(r: Ride): number {
    return this.depOffset.get(r.service.id)![r.i];
  }

  arriveOffset(r: Ride): number {
    return this.depOffset.get(r.service.id)![r.j] - r.service.dwell_min;
  }

  rideMinutes(r: Ride): number {
    return this.arriveOffset(r) - this.departOffset(r);
  }

  rideKm(r: Ride): number {
    const km = this.trackKm.get(r.service.id)!;
    return km[r.j] - km[r.i];
  }

  /** Track/road geometry from boarding to alighting (straight hops where no data). */
  ridePath(r: Ride): LatLng[] {
    const out: LatLng[] = [];
    for (const [points] of this.hops.get(r.service.id)!.slice(r.i, r.j)) {
      out.push(...(out.length ? points.slice(1) : points));
    }
    return out;
  }

  /** True when every hop of the ride follows real track or road geometry. */
  rideShaped(r: Ride): boolean {
    return this.hops
      .get(r.service.id)!
      .slice(r.i, r.j)
      .every(([, real]) => real);
  }

  rideFare(r: Ride): number {
    const s = r.service;
    if (s.flat_fare !== null) return s.flat_fare;
    return pyRound((s.fare_base + s.fare_per_km * this.rideKm(r)) / 100) * 100;
  }

  // --- reaching the network ----------------------------------------------------------------
  /** Nodes a traveller at `place` can start from (or finish at), with how they get there. */
  links(place: Place, c: Constraints): Link[] {
    const found = new Map<string, Link>();
    const city = this.cities.get(place.name);
    const cityLevel = place.tags.includes(CITY_TAG) && city !== undefined && Network.km(place, city) <= CITY_MATCH_KM;
    if (cityLevel && city !== undefined) {
      // "경주에 간다" = 경주의 역·터미널 어디든 도착. 다른 도시 역에서 시내 교통으로 넘어오는
      // 경로는 만들지 않는다 (걸어서 닿는 곳만 추가). 도심에서 먼 역일수록 조금 덜 선호한다.
      for (const n of this.byCity.get(place.name) ?? []) {
        const pref = Math.min(CITY_PREFERENCE_CAP_MIN, Network.km(n, city) * CITY_PREFERENCE_MIN_PER_KM);
        found.set(n.id, { node: n, mode: null, distance_m: 0, minutes: pref });
      }
    }
    const nearby: [number, Node][] = [];
    for (const n of this.nodes.values()) if (!found.has(n.id)) nearby.push([Network.km(place, n), n]);
    nearby.sort((x, y) => x[0] - y[0]);
    let walkers = 0;
    let transit = 0;
    const here: LatLng = [place.lat, place.lng];
    for (const [km, n] of nearby) {
      if (km > LOCAL_TRANSIT_MAX_KM || (walkers >= 6 && transit >= 4)) break;
      if (km <= AT_NODE_KM) {
        found.set(n.id, { node: n, mode: null, distance_m: 0, minutes: 0.0 });
        continue;
      }
      const hop = localHop(here, [n.lat, n.lng], km, c);
      if (hop === null) continue;
      const [mode, minutes] = hop;
      if (cityLevel && mode !== "walk") continue;
      if (mode === "walk" && walkers < 6) walkers += 1;
      else if (mode !== "walk" && transit < 4) transit += 1;
      else continue;
      const distance = pyRound(km * 1000 * (mode === "walk" ? WALK_DETOUR : 1.3));
      found.set(n.id, { node: n, mode, distance_m: distance, minutes });
    }
    return [...found.values()];
  }

  /** stations within walking-transfer distance of each other, with straight-line km */
  get neighbours(): Map<string, [Node, number][]> {
    if (this.neighbourCache) return this.neighbourCache;
    const out = new Map<string, [Node, number][]>();
    const add = (id: string, entry: [Node, number]) => {
      const list = out.get(id);
      if (list) list.push(entry);
      else out.set(id, [entry]);
    };
    for (const [a, b] of combinations([...this.nodes.values()])) {
      const km = Network.km(a, b);
      if (km <= TRANSFER_RADIUS_KM || (a.cities.some((x) => b.cities.includes(x)) && km <= 30)) {
        add(a.id, [b, km]);
        add(b.id, [a, km]);
      }
    }
    return (this.neighbourCache = out);
  }

  transfers(nodeId: string, c: Constraints): Transfer[] {
    const a = this.node(nodeId);
    const out: Transfer[] = [];
    for (const [b, km] of this.neighbours.get(nodeId) ?? []) {
      const walk = this.paths.get("walk", a.id, b.id);
      if (walk !== null && walk.km * 1000 <= c.max_walk_m) {
        const meters = pyRound(walk.km * 1000);
        out.push({ kind: "transfer", origin: a, destination: b, mode: "walk", distance_m: meters, minutes: meters / WALK_M_PER_MIN, path: walk.path });
        continue;
      }
      // 실제 보행 거리가 허용치를 넘으면 걷기는 빼고 시내 교통만 본다
      const limits = walk === null ? c : { ...c, max_walk_m: 0 };
      const hop = localHop([a.lat, a.lng], [b.lat, b.lng], km, limits);
      if (hop === null) continue;
      const [mode, minutes] = hop;
      const factor = mode === "walk" ? WALK_DETOUR : 1.3;
      out.push({ kind: "transfer", origin: a, destination: b, mode, distance_m: pyRound(km * 1000 * factor), minutes, path: [] });
    }
    return out;
  }

  /**
   * True when both places sit on this network's own `mode` services (e.g. 제주 간선버스), so a
   * synthetic provider should not invent competing lines between them.
   */
  covers(origin: Place, destination: Place, mode: Mode): boolean {
    const onMode = (p: Place): boolean => {
      for (const link of this.links(p, constraints({ max_walk_m: 1000, allowed_modes: [mode] }))) {
        if (link.mode === null && (this.ridesFrom.get(link.node.id) ?? []).some((r) => r.service.mode === mode)) return true;
      }
      return false;
    };
    return this.modes.has(mode) && onMode(origin) && onMode(destination);
  }

  // --- candidate ride chains ---------------------------------------------------------------
  /**
   * Up to `k` distinct ride chains from any start link to any end link, best first.
   *
   * Dijkstra over (node, rides used) labels with estimated minutes: ride time, half the headway as
   * expected wait, a flat penalty per transfer. A label that reaches an end node is re-queued with
   * the egress cost and becomes a candidate when it is popped, so candidates come out in true
   * estimated order.
   */
  candidates(starts: Link[], ends: Link[], c: Constraints, maxRides = 3, k = 6): Candidate[] {
    const modes = new Set(c.allowed_modes.filter((m) => this.modes.has(m)));
    if (!modes.size) return [];
    const endAt = new Map<string, Link>();
    for (const link of ends) {
      const prev = endAt.get(link.node.id);
      if (prev === undefined || link.minutes < prev.minutes) endAt.set(link.node.id, link);
    }
    // 출발 도시 안의 다른 역·터미널에서 내리는 탑승은 의미가 없다
    const home = new Set(starts.filter((s) => s.mode === null).map((s) => s.node.id));

    const heap = new Heap<Label>();
    for (const s of starts) {
      heap.push(s.minutes, { node: s.node.id, rides: 0, steps: [], start: s, lastLine: "", visited: new Set([s.node.id]), afterTransfer: false, end: null });
    }

    const settled = new Map<string, number>();
    const seen = new Set<string>();
    let found: Candidate[] = [];
    let pops = 0;
    while (heap.size && found.length < k && pops < MAX_POPS) {
      const [cost, lab] = heap.pop();
      pops += 1;
      if (lab.end !== null) {
        const sig = chainSignature(lab.steps, home, endAt);
        if (!seen.has(sig)) {
          seen.add(sig);
          found.push({ start: lab.start, steps: lab.steps, end: lab.end, est_minutes: cost });
        }
        continue;
      }
      if (lab.rides && !lab.afterTransfer && endAt.has(lab.node)) {
        const end = endAt.get(lab.node)!;
        heap.push(cost + end.minutes, { ...lab, end });
        continue; // 목적지 도시에 닿으면 더 나아가지 않는다 (더 먼 역은 같은 열차의 다른 하차로)
      }
      const key = `${lab.node}\u0000${lab.rides}`;
      const count = settled.get(key) ?? 0;
      if (count >= 2) continue;
      settled.set(key, count + 1);

      if (lab.rides < maxRides) {
        for (const ride of this.ridesFrom.get(lab.node) ?? []) {
          const s = ride.service;
          if (!modes.has(s.mode) || s.line_id === lab.lastLine || home.has(alightOf(ride))) continue;
          if (s.stops.slice(ride.i + 1, ride.j + 1).some((stop) => lab.visited.has(stop))) continue; // 지나온 역을 다시 지나가는 되돌이 경로
          const wait = Math.min(!s.departures.length ? s.headway_min / 2 : 120, MAX_WAIT_PENALTY_MIN);
          let stepCost = this.rideMinutes(ride) + wait;
          if (lab.rides) stepCost += TRANSFER_PENALTY_MIN;
          const visited = new Set(lab.visited);
          for (const stop of s.stops.slice(ride.i, ride.j + 1)) visited.add(stop);
          heap.push(cost + stepCost, {
            node: alightOf(ride),
            rides: lab.rides + 1,
            steps: [...lab.steps, ride],
            start: lab.start,
            lastLine: s.line_id,
            visited,
            afterTransfer: false,
            end: null,
          });
        }
      }
      if (lab.rides && !lab.afterTransfer) {
        for (const t of this.transfers(lab.node, c)) {
          if (lab.visited.has(t.destination.id)) continue;
          heap.push(cost + t.minutes, {
            node: t.destination.id,
            rides: lab.rides,
            steps: [...lab.steps, t],
            start: lab.start,
            lastLine: "",
            visited: new Set([...lab.visited, t.destination.id]),
            afterTransfer: true,
            end: null,
          });
        }
      }
    }
    found.sort((a, b) => a.est_minutes - b.est_minutes);
    if (found.length) {
      // 최선보다 한참 느린 후보(되돌아가는 우회 등)는 백업으로도 쓸모가 없다
      const limit = found[0].est_minutes * DETOUR_FACTOR + DETOUR_SLACK_MIN;
      found = found.filter((cand) => cand.est_minutes <= limit);
    }
    return found;
  }
}

/**
 * Chain identity where boarding anywhere in the home city (or alighting anywhere in the destination
 * city) counts as the same — the same train boarded at 용산 or 청량리 is one option.
 */
function chainSignature(steps: Step[], home: ReadonlySet<string>, endAt: ReadonlyMap<string, Link>): string {
  const rides = steps.filter((s): s is Ride => !isTransfer(s));
  return rides
    .map((r, idx) => {
      const board = idx === 0 && home.has(boardOf(r)) ? "HOME" : boardOf(r);
      const alight = idx === rides.length - 1 && endAt.has(alightOf(r)) ? "END" : alightOf(r);
      return `${r.service.line_id}|${board}|${alight}`;
    })
    .join(";");
}

export function buildNetwork(paths?: RealPaths): Network {
  const cities: [string, [number, number, boolean]][] = [...PLACES].map(([name, p]) => [name, [p.lat, p.lng, p.tags.includes("island")]]);
  const [nodes, services] = buildNodesAndServices(cities);
  return new Network(nodes, services, PLACES, paths);
}
