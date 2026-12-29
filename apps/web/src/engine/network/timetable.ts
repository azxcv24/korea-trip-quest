// Timetable sources: when do runs of a service leave one stop and reach another on a given day.

import type { Mode, Timing } from "../models";
import { seed32 } from "../sha1";
import { type Day, type Instant, MINUTE, atKst, floorMinute } from "../time";
import type { Network } from "./graph";
import type { Ride } from "./model";

export interface Run {
  depart: Instant;
  arrive: Instant;
  line: string;
  trip_ref: string | null;
  fare_krw: number | null;
  timing: Timing;
  /** 실제 시간표가 등급을 알려 주면 (KTX/무궁화) 그것으로 덮어쓴다 */
  mode: Mode | null;
  note: string | null;
}

export interface TimetableSource {
  name: string;
  /**
   * Runs boarding at the ride's first stop on `day` and reaching its last stop, by departure.
   *
   * null means "this source cannot answer for this ride" (e.g. a station it does not know), so the
   * next source is tried; an empty list means it answered: there is no service.
   */
  runs(ride: Ride, day: Day): Promise<Run[] | null>;
}

/** A fractional minute offset, rounded to microseconds like Python's timedelta. */
const offsetMs = (minutes: number): number => Math.round(minutes * 60_000_000) / 1000;

/** Deterministic timetable from each service's headway, speed and service hours. */
export class SyntheticTimetable implements TimetableSource {
  readonly name = "synthetic";

  constructor(private readonly net: Network) {}

  async runs(ride: Ride, day: Day): Promise<Run[]> {
    return this.runsSync(ride, day);
  }

  runsSync(ride: Ride, day: Day): Run[] {
    const s = ride.service;
    let starts: Instant[];
    if (s.departures.length) {
      starts = s.departures.map((tod) => atKst(day, tod));
    } else {
      let first = atKst(day, s.first);
      const last = atKst(day, s.last);
      first += (seed32(s.line_id) % Math.max(1, Math.min(s.headway_min, 30))) * MINUTE;
      const count = Math.max(0, Math.floor((last - first) / MINUTE / s.headway_min) + 1);
      starts = Array.from({ length: count }, (_, k) => first + s.headway_min * k * MINUTE);
    }
    const dep = offsetMs(this.net.departOffset(ride));
    const arr = offsetMs(this.net.arriveOffset(ride));
    const fare = this.net.rideFare(ride);
    return starts.map((t0, k) => ({
      depart: floorMinute(t0 + dep),
      arrive: floorMinute(t0 + arr) + MINUTE,
      line: s.line,
      trip_ref: s.trip_prefix ? `${s.trip_prefix} ${s.number_base + 2 * k}` : null,
      fare_krw: fare,
      timing: "synthetic",
      mode: null,
      note: null,
    }));
  }
}

/** Ask live sources first (TAGO 등) and fall back to the synthetic timetable. */
export class TimetableRouter {
  constructor(
    readonly synthetic: SyntheticTimetable,
    readonly live: TimetableSource[] = [],
    private readonly onError: (source: string, error: unknown) => void = () => {},
  ) {}

  get names(): string[] {
    return [...this.live.map((s) => s.name), this.synthetic.name];
  }

  async runs(ride: Ride, day: Day): Promise<Run[]> {
    for (const source of this.live) {
      let runs: Run[] | null;
      try {
        runs = await source.runs(ride, day);
      } catch (e) {
        this.onError(source.name, e);
        continue;
      }
      if (runs !== null) return runs;
    }
    return this.synthetic.runsSync(ride, day);
  }
}
