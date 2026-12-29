// Visiting-order optimisation for free-order waypoints.
//
// Straight-line distance is only a proxy; transit connectivity is handled by the planner. Small
// sets (most trips) are solved exactly with Held–Karp dynamic programming; larger ones use
// nearest-neighbour starts improved by 2-opt and or-opt moves.

import { distanceKm } from "./geo";
import type { Place } from "./models";
import { pyRound } from "./pymath";

const EXACT_LIMIT = 13;

/**
 * Waypoints in the order minimising straight-line distance from start to end. Without a fixed end
 * the path is open (it may finish at any waypoint).
 */
export function orderWaypoints(start: Place, waypoints: Place[], end: Place | null, roundTrip: boolean): Place[] {
  const n = waypoints.length;
  if (n < 2) return [...waypoints];
  const meters = (a: Place, b: Place) => pyRound(distanceKm(a, b) * 1000);
  const fromStart = waypoints.map((w) => meters(start, w));
  const between = waypoints.map((a) => waypoints.map((b) => meters(a, b)));
  const target = roundTrip ? start : end;
  const toEnd = waypoints.map((w) => (target ? meters(w, target) : 0));

  const order = n <= EXACT_LIMIT ? exact(fromStart, between, toEnd) : heuristic(fromStart, between, toEnd);
  return order.map((i) => waypoints[i]);
}

function cost(order: number[], fromStart: number[], between: number[][], toEnd: number[]): number {
  let total = fromStart[order[0]] + toEnd[order[order.length - 1]];
  for (let k = 1; k < order.length; k++) total += between[order[k - 1]][order[k]];
  return total;
}

function exact(fromStart: number[], between: number[][], toEnd: number[]): number[] {
  const n = fromStart.length;
  const full = (1 << n) - 1;
  const best = new Float64Array((1 << n) * n).fill(Infinity);
  const prev = new Int8Array((1 << n) * n).fill(-1);
  for (let i = 0; i < n; i++) best[(1 << i) * n + i] = fromStart[i];
  for (let mask = 1; mask <= full; mask++) {
    for (let last = 0; last < n; last++) {
      const here = best[mask * n + last];
      if (!(mask & (1 << last)) || here === Infinity) continue;
      for (let next = 0; next < n; next++) {
        if (mask & (1 << next)) continue;
        const m2 = mask | (1 << next);
        const value = here + between[last][next];
        if (value < best[m2 * n + next]) {
          best[m2 * n + next] = value;
          prev[m2 * n + next] = last;
        }
      }
    }
  }
  let last = 0;
  for (let i = 1; i < n; i++) if (best[full * n + i] + toEnd[i] < best[full * n + last] + toEnd[last]) last = i;
  const order: number[] = [];
  let mask = full;
  while (last !== -1) {
    order.push(last);
    const p = prev[mask * n + last];
    mask &= ~(1 << last);
    last = p;
  }
  return order.reverse();
}

function heuristic(fromStart: number[], between: number[][], toEnd: number[]): number[] {
  const n = fromStart.length;
  let bestOrder: number[] = [];
  let bestCost = Infinity;
  for (let first = 0; first < n; first++) {
    const order = [first];
    const used = new Set(order);
    while (order.length < n) {
      const last = order[order.length - 1];
      let next = -1;
      for (let j = 0; j < n; j++) if (!used.has(j) && (next === -1 || between[last][j] < between[last][next])) next = j;
      order.push(next);
      used.add(next);
    }
    improve(order, fromStart, between, toEnd);
    const c = cost(order, fromStart, between, toEnd);
    if (c < bestCost) {
      bestCost = c;
      bestOrder = order;
    }
  }
  return bestOrder;
}

/** 2-opt and or-opt (move a run of 1–3 stops) until no move shortens the route. */
function improve(order: number[], fromStart: number[], between: number[][], toEnd: number[]): void {
  const n = order.length;
  let current = cost(order, fromStart, between, toEnd);
  for (let improved = true; improved; ) {
    improved = false;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const candidate = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        const c = cost(candidate, fromStart, between, toEnd);
        if (c < current) {
          order.splice(0, n, ...candidate);
          current = c;
          improved = true;
        }
      }
    }
    for (let len = 1; len <= 3; len++) {
      for (let i = 0; i + len <= n; i++) {
        const run = order.slice(i, i + len);
        const rest = [...order.slice(0, i), ...order.slice(i + len)];
        for (let at = 0; at <= rest.length; at++) {
          if (at === i) continue;
          const candidate = [...rest.slice(0, at), ...run, ...rest.slice(at)];
          const c = cost(candidate, fromStart, between, toEnd);
          if (c < current) {
            order.splice(0, n, ...candidate);
            current = c;
            improved = true;
          }
        }
      }
    }
  }
}
