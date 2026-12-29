import type { LatLng } from "./models";
import { radians } from "./pymath";

const EARTH_RADIUS_KM = 6371.0088;

interface Point {
  lat: number;
  lng: number;
}

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const p1 = radians(aLat);
  const p2 = radians(bLat);
  const dp = p2 - p1;
  const dl = radians(bLng - aLng);
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export const distanceKm = (a: Point, b: Point): number => haversineKm(a.lat, a.lng, b.lat, b.lng);

/** Point a fraction `f` of the way from a to b (planar; fine at city scale). */
export const lerp = (a: Point, b: Point, f: number): LatLng => [a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f];
