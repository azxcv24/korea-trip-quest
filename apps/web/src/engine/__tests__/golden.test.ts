// The TypeScript engine must reproduce the original Python planner exactly. golden/planner.json was
// generated from the Python implementation (synthetic timetables, no API keys) before it was retired.

import { describe, expect, it } from "vitest";

import { type Itinerary, type Leg, type Plan, replanFromJson, transitLegs, tripFromJson } from "../models";
import { toIso } from "../time";
import golden from "./golden/planner.json";
import { offlinePlanner } from "./helpers";

// Python round(x, 5) rounds the exact binary value, like toFixed
const r5 = (x: number) => Number(x.toFixed(5));

function legSummary(l: Leg) {
  return {
    mode: l.mode,
    line: l.line,
    trip_ref: l.trip_ref,
    origin: l.origin.name,
    destination: l.destination.name,
    depart_at: toIso(l.depart),
    arrive_at: toIso(l.arrive),
    distance_m: l.distance_m,
    fare_krw: l.fare_krw,
    stop_count: l.stop_count,
    timing: l.timing,
    shaped: l.shaped,
    points: l.path.length,
    first: l.path.length ? [r5(l.path[0][0]), r5(l.path[0][1])] : null,
    last: l.path.length ? [r5(l.path[l.path.length - 1][0]), r5(l.path[l.path.length - 1][1])] : null,
  };
}

function itSummary(it: Itinerary | null) {
  if (it === null) return null;
  const fare = it.quoted_fare_krw ?? (transitLegs(it).some((l) => l.fare_krw === null) ? null : transitLegs(it).reduce((s, l) => s + (l.fare_krw ?? 0), 0));
  return { provider: it.provider, notes: it.notes, fare_krw: fare, legs: it.legs.map(legSummary) };
}

function planSummary(p: Plan) {
  return {
    version: p.version,
    excluded: p.excluded,
    history: p.history.map((h) => ({ version: h.version, disruption: h.disruption, from_segment: h.from_segment })),
    segments: p.segments.map((s) => ({
      index: s.index,
      origin: s.origin.name,
      destination: s.destination.name,
      earliest_depart_at: toIso(s.earliest_depart),
      status: s.status,
      overnight_before: s.overnight_before,
      notes: s.notes,
      primary: itSummary(s.primary),
      backups: s.backups.map(itSummary),
    })),
  };
}

const planner = offlinePlanner();

describe("planner matches the Python reference", () => {
  for (const c of golden.cases) {
    it(c.name, async () => {
      const plan = await planner.build(tripFromJson(c.request));
      expect(planSummary(plan)).toEqual(c.plan);
    });
  }

  const ops = Object.fromEntries(golden.ops.map((o) => [o.name, o])) as Record<string, (typeof golden.ops)[number]>;

  it("replan after a cancelled train, then switch to a backup", async () => {
    const op = ops["replan-cancel-train"];
    const plan = await planner.build(tripFromJson(op.request));
    const replanned = await planner.replan(plan, replanFromJson(op.replan));
    expect(planSummary(replanned)).toEqual(op.replanned);
    const selected = await planner.selectBackup(replanned, 0, replanned.segments[0].backups[0].id);
    expect(planSummary(selected)).toEqual(op.selected);
  });

  it("select a backup", async () => {
    const op = ops["select-backup"];
    const plan = await planner.build(tripFromJson(op.request));
    const selected = await planner.selectBackup(plan, 0, plan.segments[0].backups[0].id);
    expect(planSummary(selected)).toEqual(op.selected);
  });

  for (const name of ["cancel-bus-run", "cancel-bus-line"]) {
    it(name, async () => {
      const op = ops[name];
      const plan = await planner.build(tripFromJson(op.request));
      expect(planSummary(await planner.replan(plan, replanFromJson(op.replan)))).toEqual(op.replanned);
    });
  }
});
