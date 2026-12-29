// Route provider over the curated network (철도·고속/시외버스·여객선·제주 간선버스).
//
// Candidate ride chains come from the time-independent graph; each chain is then fitted to a
// timetable (TAGO when configured, synthetic otherwise) to produce concrete itineraries.

import { type Constraints, type Itinerary, type LatLng, type Leg, type Mode, type Place, departOf, itinerary, leg, signature } from "../models";
import { type Candidate, type Link, type Network, isTransfer } from "../network/graph";
import { type Ride, alightOf, boardOf, nodePlace } from "../network/model";
import type { Run, TimetableRouter } from "../network/timetable";
import { pyRound } from "../pymath";
import { type Instant, MINUTE, atKst, kstDay } from "../time";
import type { RouteProvider, RouteQuery } from "./base";

const HOP_LINES: Partial<Record<Mode, string>> = { city_bus: "시내버스 (노선 미정)", subway: "지하철 (노선 미정)" };
const HOP_FARE = 1500;
const RAIL_MODES = new Set<Mode>(["train_high_speed", "train_normal"]);
const BOARDING_MIN: Partial<Record<Mode, number>> = { train_high_speed: 10, train_normal: 10, ferry: 30 };

const ceilMinutes = (m: number): number => Math.ceil(m) * MINUTE;

function inWindow(run: Run, c: Constraints): boolean {
  const day = kstDay(run.depart);
  return atKst(day, c.day_start) <= run.depart && run.arrive <= atKst(day, c.day_end);
}

function hopLeg(mode: Mode, origin: Place, destination: Place, depart: Instant, minutes: number, meters: number, path: LatLng[] = []): Leg {
  return leg({
    mode,
    line: HOP_LINES[mode] ?? null,
    origin,
    destination,
    depart,
    arrive: depart + ceilMinutes(minutes),
    distance_m: meters,
    fare_krw: mode === "walk" ? null : HOP_FARE,
    path: path.length
      ? [...path]
      : [
          [origin.lat, origin.lng],
          [destination.lat, destination.lng],
        ],
    timing: "estimated",
    shaped: path.length > 0,
  });
}

export class NetworkProvider implements RouteProvider {
  readonly name = "network";

  constructor(
    private readonly net: Network,
    private readonly timetables: TimetableRouter,
    private readonly departures = 3,
    private readonly chains = 6,
  ) {}

  async search(query: RouteQuery): Promise<Itinerary[]> {
    const c = query.constraints;
    if (!c.allowed_modes.some((m) => this.net.modes.has(m))) return [];
    const starts = this.net.links(query.origin, c);
    const ends = this.net.links(query.destination, c);
    if (!starts.length || !ends.length) return [];
    const maxRides = c.max_transfers === null ? 3 : Math.max(1, Math.min(3, c.max_transfers + 1));
    const out: Itinerary[] = [];
    const seen = new Set<string>();
    for (const cand of this.net.candidates(starts, ends, c, maxRides, this.chains)) {
      for (let variant = 0; variant < this.departures; variant++) {
        const it = await this.fit(cand, query, variant);
        if (it === null) break;
        const key = `${signature(it)}\u0003${departOf(it)}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(it);
        }
      }
    }
    return out;
  }

  /**
   * The `skip`-th usable run at or after `ready`, rolling over to tomorrow's first runs (overnight
   * at the boarding point) when today has too few left.
   */
  private async nextRun(ride: Ride, ready: Instant, c: Constraints, skip: number): Promise<Run | null> {
    const usable: Run[] = [];
    for (const offset of [0, 1]) {
      const day = kstDay(ready) + offset;
      const lower = offset === 0 ? ready : atKst(day, c.day_start);
      const runs = await this.timetables.runs(ride, day);
      usable.push(...runs.filter((r) => r.depart >= lower && inWindow(r, c)));
      if (usable.length > skip) return usable[skip];
    }
    return null;
  }

  private async fit(cand: Candidate, q: RouteQuery, variant: number): Promise<Itinerary | null> {
    const c = q.constraints;
    const legs: Leg[] = [];
    const notes: string[] = [];
    const access: Link | null = cand.start.mode !== null ? cand.start : null;
    let here = nodePlace(cand.start.node);
    let prevTransit = access !== null && access.mode !== "walk";
    let ready = q.depart + ceilMinutes(access ? access.minutes : 0);
    let firstRide = true;

    for (const step of cand.steps) {
      if (isTransfer(step)) {
        const hop = hopLeg(step.mode, here, nodePlace(step.destination), ready, step.minutes, step.distance_m, step.path);
        legs.push(hop);
        if (step.mode !== "walk") notes.push(`${step.origin.name}→${step.destination.name} 시내 이동은 추정입니다`);
        here = hop.destination;
        ready = hop.arrive;
        prevTransit = step.mode !== "walk";
        continue;
      }
      const svc = step.service;
      const buffer = BOARDING_MIN[svc.mode] ?? 5;
      const gap = prevTransit ? Math.max(buffer, c.min_transfer_minutes) : buffer;
      const run = await this.nextRun(step, ready + gap * MINUTE, c, firstRide ? variant : 0);
      if (run === null) return null;
      if (firstRide && access !== null) {
        // 첫 차 시각에 맞춰 집을 나선다: 접근 이동은 탑승 여유를 두고 도착하도록 역산
        const start = run.depart - gap * MINUTE - ceilMinutes(access.minutes);
        legs.push(hopLeg(access.mode ?? "walk", q.origin, here, start, access.minutes, access.distance_m));
        if (access.mode !== "walk") notes.push(`${here.name}까지 시내 이동은 추정입니다`);
      }
      const board = this.net.node(boardOf(step));
      const alight = this.net.node(alightOf(step));
      legs.push(
        leg({
          mode: run.mode ?? svc.mode,
          line: run.line,
          trip_ref: run.trip_ref,
          origin: nodePlace(board),
          destination: nodePlace(alight),
          depart: run.depart,
          arrive: run.arrive,
          distance_m: pyRound(this.net.rideKm(step) * 1000),
          fare_krw: run.fare_krw,
          // 철도는 정차역 목록이 실제 정차 패턴이지만 버스는 주요 정류장만 알고 있다
          stop_count: RAIL_MODES.has(svc.mode) ? step.j - step.i : null,
          path: this.net.ridePath(step),
          shaped: this.net.rideShaped(step),
          timing: run.timing,
        }),
      );
      if (run.note && !notes.includes(run.note)) notes.push(run.note);
      here = nodePlace(alight);
      ready = run.arrive;
      prevTransit = true;
      firstRide = false;
    }

    const end = cand.end;
    if (end.mode !== null) {
      legs.push(hopLeg(end.mode, here, q.destination, ready + 2 * MINUTE, end.minutes, end.distance_m));
      if (end.mode !== "walk") notes.push(`${here.name}에서 목적지까지 시내 이동은 추정입니다`);
    }
    return itinerary(this.name, legs, { notes });
  }
}


