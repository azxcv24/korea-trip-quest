// Plan construction, backup selection and replanning.

import { violations } from "./constraints";
import {
  type Constraints,
  type Itinerary,
  type Leg,
  type Place,
  type Plan,
  type ReplanRequest,
  type Segment,
  type Timing,
  type TripRequest,
  arriveOf,
  departOf,
  fareOf,
  newId,
  overnightsOf,
  signature,
  timingOf,
  transfersOf,
  transitLegs,
  walkMeters,
} from "./models";
import { orderWaypoints } from "./ordering";
import type { RouteProvider } from "./providers/base";
import { pairwise, unique } from "./pymath";
import { type Instant, MINUTE, atKst, floorMinute, hhmm, kstDay, nextWindowStart } from "./time";

export class PlanningError extends Error {}

/** Ways to mark a leg unusable: the whole line (운휴), a trip number, or one run ("750번@08:26"). */
export function runKeys(leg: Leg): Set<string> {
  const keys = new Set<string>();
  if (leg.line) keys.add(leg.line);
  if (leg.trip_ref) keys.add(leg.trip_ref);
  if (leg.line) keys.add(`${leg.line}@${hhmm(leg.depart)}`);
  return keys;
}

// 같은 조건이면 실제 시간표를 고른다 (모의 시각은 실제와 다를 수 있다)
const TIMING_PENALTY_MIN: Record<Timing, number> = { scheduled: 0.0, estimated: 5.0, synthetic: 15.0 };

/** Lower is better: minutes until arrival plus penalties approximating traveller effort. */
export function score(it: Itinerary, earliest: Instant): number {
  const minutes = (arriveOf(it) - earliest) / MINUTE;
  const effort = 12 * transfersOf(it) + walkMeters(it) / 80 + (fareOf(it) || 0) / 1500;
  return minutes + effort + TIMING_PENALTY_MIN[timingOf(it)];
}

/** The physical runs an itinerary rides: train numbers, or "노선@출발시각" for buses. */
export function tripKeys(it: Itinerary): Set<string> {
  const keys = new Set<string>();
  for (const leg of transitLegs(it)) {
    if (leg.trip_ref || leg.line) keys.add(leg.trip_ref || `${leg.line}@${hhmm(leg.depart)}`);
  }
  return keys;
}

/**
 * Choose backups that cover different failure modes rather than just the next-best scores.
 *
 * First a different line/mode combination that shares no run with the primary (the primary's train
 * is cancelled or full), then the same combination's next departure (the primary was missed), then
 * whatever scores best.
 */
export function pickBackups(primary: Itinerary, ranked: Itinerary[], n: number): Itinerary[] {
  if (n <= 0) return [];
  const sig = signature(primary);
  const runs = tripKeys(primary);
  const others = ranked.filter((it) => signature(it) !== sig);
  const different = others.find((it) => ![...tripKeys(it)].some((k) => runs.has(k))) ?? others[0] ?? null;
  const later = ranked.find((it) => signature(it) === sig && departOf(it) > departOf(primary)) ?? null;
  const chosen: Itinerary[] = [];
  for (const it of [different, later, ...ranked]) {
    if (it !== null && chosen.every((c) => c.id !== it.id)) chosen.push(it);
    if (chosen.length === n) break;
  }
  return chosen;
}

function segmentNotes(origin: Place, primary: Itinerary, overnightBefore: boolean): string[] {
  const notes: string[] = [];
  if (overnightBefore) notes.push(`${origin.name}에서 숙박 후 다음 날 출발`);
  const nights = overnightsOf(primary);
  if (nights) notes.push(`이동 중 ${nights}박 필요 (환승지 숙박)`);
  return notes;
}

export class Planner {
  constructor(
    readonly providers: RouteProvider[],
    private readonly onProviderError: (provider: string, error: unknown) => void = () => {},
  ) {
    if (!providers.length) throw new Error("at least one route provider is required");
  }

  async build(req: TripRequest, now: Instant = Date.now()): Promise<Plan> {
    const stops = this.resolveStops(req);
    const segments = await this.planRoute(stops, req.depart, req, 0, new Set());
    return { id: newId(), version: 1, created_at: now, request: req, segments, history: [], excluded: [] };
  }

  /** Rebuild everything from the traveller's current position after a disruption. */
  async replan(plan: Plan, r: ReplanRequest): Promise<Plan> {
    if (r.next_segment_index > plan.segments.length) throw new PlanningError("next_segment_index가 구간 수를 넘습니다");
    const done = plan.segments.slice(0, r.next_segment_index).map((s) => ({ ...s, status: "done" as const }));
    const skip = new Set(r.skip_waypoints);
    const remaining = plan.segments
      .slice(r.next_segment_index)
      .map((s) => s.destination)
      .filter((p) => !skip.has(p.name));
    const req: TripRequest = { ...plan.request, constraints: r.constraints ?? plan.request.constraints };
    const excluded = unique([...plan.excluded, ...r.exclude_lines]);
    const rebuilt = await this.planRoute([r.current, ...remaining], r.now, req, done.length, new Set(excluded));
    return {
      ...plan,
      version: plan.version + 1,
      request: req,
      segments: [...done, ...rebuilt],
      history: [
        ...plan.history,
        { version: plan.version + 1, at: r.now, disruption: r.disruption, from_segment: r.next_segment_index, note: r.note },
      ],
      excluded,
    };
  }

  /** Promote a backup to primary and re-time every later segment around it. */
  async selectBackup(plan: Plan, index: number, itineraryId: string): Promise<Plan> {
    if (!(index >= 0 && index < plan.segments.length)) throw new PlanningError("구간 번호가 올바르지 않습니다");
    const seg = plan.segments[index];
    const chosen = seg.backups.find((b) => b.id === itineraryId);
    if (!chosen) throw new PlanningError("해당 백업 경로가 없습니다");
    const backups = seg.backups.filter((b) => b.id !== itineraryId);
    if (seg.primary !== null) backups.unshift(seg.primary);
    const overnight = kstDay(departOf(chosen)) > kstDay(seg.earliest_depart);
    const promoted: Segment = {
      ...seg,
      primary: chosen,
      backups,
      status: "planned",
      overnight_before: overnight,
      notes: segmentNotes(seg.origin, chosen, overnight),
    };
    const ready = arriveOf(chosen) + plan.request.stay_minutes * MINUTE;
    const laterStops = [seg.destination, ...plan.segments.slice(index + 1).map((s) => s.destination)];
    const tail = await this.planRoute(laterStops, ready, plan.request, index + 1, new Set(plan.excluded));
    return { ...plan, version: plan.version + 1, segments: [...plan.segments.slice(0, index), promoted, ...tail] };
  }

  /** Query every provider, keep only constraint-satisfying itineraries, best first. */
  async search(origin: Place, destination: Place, depart: Instant, c: Constraints, exclude: ReadonlySet<string> = new Set()): Promise<Itinerary[]> {
    const query = { origin, destination, depart, constraints: c };
    const results = await Promise.allSettled(this.providers.map((p) => p.search(query)));
    const candidates: Itinerary[] = [];
    results.forEach((result, i) => {
      if (result.status === "rejected") this.onProviderError(this.providers[i].name, result.reason);
      else candidates.push(...result.value);
    });

    const seen = new Set<string>();
    const valid: Itinerary[] = [];
    for (const it of candidates) {
      if (departOf(it) < depart - MINUTE) continue;
      if (exclude.size && transitLegs(it).some((leg) => [...runKeys(leg)].some((key) => exclude.has(key)))) continue;
      if (violations(it, c).length) continue;
      const key = `${signature(it)}\u0003${floorMinute(departOf(it))}`;
      if (seen.has(key)) continue;
      seen.add(key);
      valid.push(it);
    }
    const scored = valid.map((it) => [score(it, depart), it] as const);
    scored.sort((a, b) => a[0] - b[0]);
    return scored.map(([, it]) => it);
  }

  private resolveStops(req: TripRequest): Place[] {
    const end = req.round_trip ? req.start : req.end;
    let waypoints = [...req.waypoints];
    if (req.optimize_order && waypoints.length > 1) waypoints = orderWaypoints(req.start, waypoints, end, req.round_trip);
    const stops = [req.start, ...waypoints, ...(end !== null ? [end] : [])];
    if (stops.length < 2) throw new PlanningError("출발지 외에 경유지나 도착지가 하나 이상 필요합니다");
    return stops;
  }

  private async planRoute(stops: Place[], readyAt: Instant, req: TripRequest, firstIndex: number, exclude: ReadonlySet<string>): Promise<Segment[]> {
    const segments: Segment[] = [];
    let ready = readyAt;
    let offset = 0;
    for (const [origin, destination] of pairwise(stops)) {
      const seg = await this.planSegment(firstIndex + offset, origin, destination, ready, req, exclude);
      segments.push(seg);
      if (seg.primary !== null) ready = arriveOf(seg.primary) + req.stay_minutes * MINUTE;
      offset += 1;
    }
    return segments;
  }

  private async planSegment(index: number, origin: Place, destination: Place, readyAt: Instant, req: TripRequest, exclude: ReadonlySet<string>): Promise<Segment> {
    const c = req.constraints;
    const earliest = nextWindowStart(readyAt, c.day_start, c.day_end);
    let options = await this.search(origin, destination, earliest, c, exclude);
    if (!options.length) {
      // 오늘 남은 편이 없거나 모두 제약에 걸리면 다음 날 이동 시작 시각으로 한 번 더
      const tomorrow = atKst(kstDay(earliest) + 1, c.day_start);
      options = await this.search(origin, destination, tomorrow, c, exclude);
    }
    const seg: Segment = {
      index,
      origin,
      destination,
      earliest_depart: earliest,
      primary: null,
      backups: [],
      status: "planned",
      overnight_before: false,
      notes: [],
    };
    if (!options.length) {
      seg.status = "unreachable";
      seg.notes.push("허용된 이동수단으로는 경로를 찾지 못했습니다. 제약을 완화하거나 경유지를 바꿔 보세요.");
      return seg;
    }
    seg.primary = options[0];
    seg.backups = pickBackups(seg.primary, options.slice(1), req.backups_per_segment);
    seg.overnight_before = kstDay(departOf(seg.primary)) > kstDay(readyAt);
    seg.notes = segmentNotes(origin, seg.primary, seg.overnight_before);
    return seg;
  }
}
