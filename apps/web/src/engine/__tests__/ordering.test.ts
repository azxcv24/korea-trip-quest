// The visiting-order optimiser replaced OR-Tools (guided local search with a time limit). It must find
// routes at least as short as the Python version did on the same inputs.

import { describe, expect, it } from "vitest";

import { cityPlace } from "../gazetteer";
import { distanceKm } from "../geo";
import type { Place } from "../models";
import { orderWaypoints } from "../ordering";
import { pyRound } from "../pymath";
import cases from "./golden/ordering.json";

function cost(start: Place, order: Place[], end: Place | null): number {
  const seq = [start, ...order, ...(end ? [end] : [])];
  let total = 0;
  for (let i = 1; i < seq.length; i++) total += pyRound(distanceKm(seq[i - 1], seq[i]) * 1000);
  return total;
}

describe("orderWaypoints", () => {
  for (const c of cases) {
    it(`${c.name} (${c.waypoints.length} waypoints)`, () => {
      const start = cityPlace(c.start);
      const end = c.end ? cityPlace(c.end) : null;
      const waypoints = c.waypoints.map(cityPlace);
      const order = orderWaypoints(start, waypoints, end, c.round_trip);
      expect([...order].map((p) => p.name).sort()).toEqual([...c.waypoints].sort());
      const mine = cost(start, order, c.round_trip ? start : end);
      expect(mine).toBeLessThanOrEqual(c.python_cost);
    });
  }

  it("keeps fewer than two waypoints as they are", () => {
    const seoul = cityPlace("서울");
    expect(orderWaypoints(seoul, [cityPlace("부산")], null, false).map((p) => p.name)).toEqual(["부산"]);
  });
});
