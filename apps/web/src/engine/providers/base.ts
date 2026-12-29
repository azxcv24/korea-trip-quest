import type { Constraints, Itinerary, Place } from "../models";
import type { Instant } from "../time";

export interface RouteQuery {
  origin: Place;
  destination: Place;
  depart: Instant;
  constraints: Constraints;
}

/**
 * A source of candidate itineraries.
 *
 * Providers should push mode filters down to the upstream API where it supports them, but the
 * planner re-validates every itinerary against the constraints, so over-returning is safe.
 */
export interface RouteProvider {
  name: string;
  search(query: RouteQuery): Promise<Itinerary[]>;
}

/** An upstream API answered with an error (bad key, quota, malformed response, blocked by CORS…). */
export class UpstreamError extends Error {
  constructor(
    readonly provider: string,
    message: string,
  ) {
    super(`${provider}: ${message}`);
  }
}
