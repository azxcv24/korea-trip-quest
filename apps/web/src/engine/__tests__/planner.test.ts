// Planner behaviour beyond the golden comparison: constraints, limits and replanning rules.

import { describe, expect, it } from "vitest";

import { PRESETS_BY_ID, violations } from "../constraints";
import { PLACES } from "../gazetteer";
import {
  type Leg,
  type Mode,
  MAX_WAYPOINTS,
  ValidationError,
  constraints,
  itinerary,
  leg as makeLeg,
  place,
  placeToJson,
  planFromJson,
  planToJson,
  transitLegs,
  tripFromJson,
} from "../models";
import { pickBackups } from "../planner";
import { MINUTE, parseIso } from "../time";
import { offlinePlanner } from "./helpers";

const A = place("A", 37.5, 127.0);
const B = place("B", 37.6, 127.1);
const T0 = parseIso("2026-10-03T09:00:00+09:00");
const DEPART = parseIso("2026-11-02T08:00:00+09:00");

const leg = (mode: Mode, start: number, end: number, distance_m = 1000, extra: Partial<Leg> = {}): Leg =>
  makeLeg({ mode, origin: A, destination: B, depart: T0 + start * MINUTE, arrive: T0 + end * MINUTE, distance_m, ...extra });

describe("constraints", () => {
  it("city bus only rejects trains", () => {
    const c = PRESETS_BY_ID.city_bus_only.constraints;
    expect(violations(itinerary("t", [leg("walk", 0, 5, 300), leg("city_bus", 10, 40)]), c)).toEqual([]);
    expect(violations(itinerary("t", [leg("train_normal", 10, 40)]), c).length).toBeGreaterThan(0);
  });

  it("long walks and tight transfers are violations", () => {
    const it = itinerary("t", [leg("walk", 0, 40, 3000), leg("city_bus", 40, 60), leg("subway", 62, 80)]);
    expect(violations(it, PRESETS_BY_ID.all_transit.constraints)).toHaveLength(2);
  });

  it("legs outside the daily window are violations", () => {
    const it = itinerary("t", [leg("express_bus", 12 * 60, 14 * 60)]); // 21:00 → 23:00
    expect(violations(it, PRESETS_BY_ID.all_transit.constraints).length).toBeGreaterThan(0);
  });
});

describe("planner", () => {
  const planner = offlinePlanner();
  const trip = (extra: Record<string, unknown> = {}) =>
    tripFromJson({ start: placeToJson(PLACES.get("서울")!), end: placeToJson(PLACES.get("대전")!), depart_at: "2026-11-02T08:00:00+09:00", ...extra });

  it("rejects bad input with a message instead of freezing", () => {
    const seoul = placeToJson(PLACES.get("서울")!);
    expect(() => trip({ waypoints: Array(MAX_WAYPOINTS + 1).fill(seoul) })).toThrow(ValidationError);
    expect(() => trip({ stay_minutes: 10 ** 10 })).toThrow(ValidationError);
    expect(() => trip({ depart_at: "9999-12-31T23:30:00" })).toThrow(ValidationError);
    expect(() => trip({ start: { name: "x", lat: Infinity, lng: 0 } })).toThrow(ValidationError);
    expect(() => trip({ constraints: { day_start: "23:00", day_end: "05:00" } })).toThrow(ValidationError);
  });

  it("round-trips a plan through its stored JSON", async () => {
    const plan = await planner.build(trip({ waypoints: [placeToJson(PLACES.get("천안")!)] }));
    const json = JSON.parse(JSON.stringify(planToJson(plan)));
    expect(planToJson(planFromJson(json))).toEqual(json);
    expect(json.segments[0].primary.duration_min).toBeGreaterThan(0);
  });

  it("keeps cancelled lines out after switching to a backup", async () => {
    const plan = await planner.build(
      tripFromJson({
        start: placeToJson(PLACES.get("서울")!),
        waypoints: [placeToJson(PLACES.get("대전")!)],
        end: placeToJson(PLACES.get("부산")!),
        optimize_order: false,
        depart_at: "2026-11-02T08:00:00+09:00",
        constraints: { ...PRESETS_BY_ID.train_only.constraints, allowed_modes: ["train_high_speed"], day_start: "07:00", day_end: "22:00" },
      }),
    );
    const replanned = await planner.replan(plan, {
      current: PLACES.get("서울")!,
      now: DEPART + 5 * MINUTE,
      next_segment_index: 0,
      disruption: "cancelled",
      exclude_lines: ["SRT"],
      skip_waypoints: [],
      constraints: null,
      note: null,
    });
    expect(replanned.excluded).toEqual(["SRT"]);
    const seg = replanned.segments[0];
    expect(seg.backups.length).toBeGreaterThan(0);
    const switched = await planner.selectBackup(replanned, 0, seg.backups[0].id);
    for (const s of switched.segments.slice(1)) {
      for (const it of [s.primary, ...s.backups]) {
        expect(it).not.toBeNull();
        expect(transitLegs(it!).map((l) => l.line)).not.toContain("SRT");
      }
    }
  });

  it("orders free waypoints before planning", async () => {
    const plan = await planner.build(
      tripFromJson({
        start: placeToJson(PLACES.get("서울")!),
        waypoints: ["부산", "대전", "대구"].map((n) => placeToJson(PLACES.get(n)!)),
        depart_at: "2026-11-02T08:00:00+09:00",
      }),
    );
    expect(plan.segments.map((s) => s.destination.name)).toEqual(["대전", "대구", "부산"]);
  });

  it("an island with buses only is unreachable", async () => {
    const plan = await planner.build(
      tripFromJson({
        start: placeToJson(PLACES.get("목포")!),
        end: placeToJson(PLACES.get("제주시")!),
        depart_at: "2026-11-02T08:00:00+09:00",
        constraints: { allowed_modes: ["city_bus", "intercity_bus", "express_bus"] },
      }),
    );
    expect(plan.segments[0].status).toBe("unreachable");
    expect(planToJson(plan).warnings).toHaveLength(1);
  });

  it("a backup for cancellation avoids the primary's train", () => {
    const train = (ref: string, start: number) => itinerary("t", [leg("train_high_speed", start, start + 60, 1000, { line: "KTX", trip_ref: ref })]);
    const primary = train("KTX 1", 0);
    const sameTrainLater = itinerary("t", [leg("train_high_speed", 0, 60, 1000, { line: "KTX", trip_ref: "KTX 1" }), leg("city_bus", 70, 90, 1000, { line: "1번" })]);
    const otherLine = itinerary("t", [leg("train_normal", 30, 120, 1000, { line: "무궁화호", trip_ref: "무궁화호 5" })]);
    const next = train("KTX 3", 30);
    const [first, second] = pickBackups(primary, [sameTrainLater, otherLine, next], 2);
    expect(first.id).toBe(otherLine.id);
    expect(second.id).toBe(next.id);
  });
});

it("constraints() defaults match the original API", () => {
  expect(constraints()).toMatchObject({ max_walk_m: 1500, max_transfers: null, min_transfer_minutes: 5, day_start: 420, day_end: 1320 });
});
