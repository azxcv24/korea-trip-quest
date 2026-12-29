// Real paths between network stops, precomputed from OpenStreetMap (apps/api/scripts/build_network_shapes.py).
//
// rail: track geometry and length between consecutive stations · road: road geometry, length and
// driving time between bus stops/terminals · walk: street path between nearby stations/terminals.
// Data © OpenStreetMap contributors, Overture Maps Foundation (ODbL).

import type { LatLng } from "../models";

export type PathKind = "rail" | "road" | "walk";

export interface RealPath {
  km: number;
  /** (lat, lng), from the first node to the second */
  path: LatLng[];
  /** 도로: 승용차 기준 주행 시간 */
  minutes: number | null;
}

interface Entry {
  km: number;
  path: LatLng[];
  min?: number;
}

export type RealPathData = Partial<Record<PathKind, Record<string, Entry>>>;

export class RealPaths {
  private readonly pairs: Record<PathKind, Record<string, Entry>>;

  constructor(data: RealPathData = {}) {
    this.pairs = { rail: data.rail ?? {}, road: data.road ?? {}, walk: data.walk ?? {} };
  }

  get size(): number {
    return Object.values(this.pairs).reduce((n, v) => n + Object.keys(v).length, 0);
  }

  get(kind: PathKind, a: string, b: string): RealPath | null {
    const pairs = this.pairs[kind];
    let entry = pairs[`${a}|${b}`];
    let reverse = false;
    if (entry === undefined) {
      entry = pairs[`${b}|${a}`];
      reverse = true;
    }
    if (entry === undefined) return null;
    const points = entry.path.map(([lat, lng]) => [lat, lng] as LatLng);
    if (reverse) points.reverse();
    return { km: entry.km, path: points, minutes: entry.min ?? null };
  }
}
