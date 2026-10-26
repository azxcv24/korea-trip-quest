// Street geometry for walking and bus legs, fetched once per leg and stored in the plan so the
// map keeps showing real roads offline. Rail, subway and ferry legs keep station-to-station lines.
import { api } from "./api";
import type { Itinerary, Mode, Plan } from "./types";

const SHAPEABLE = new Set<Mode>(["walk", "city_bus", "village_bus", "intercity_bus", "express_bus", "taxi"]);
const BATCH = 40;

export interface ShapePatch {
  itineraryId: string;
  legIndex: number;
  path: [number, number][];
}

let serverAvailable = true;
// Legs the server already answered "keep your line" for (short walks, no road route) this session.
const answered = new Set<string>();

const legKey = (mode: Mode, path: [number, number][]) => `${mode}:${path[0]}:${path.at(-1)}`;

/** Ask for street shapes of every unshaped walking/bus leg in one segment (primary and backups). */
export async function shapeSegment(plan: Plan, index: number): Promise<ShapePatch[]> {
  const segment = plan.segments.find((s) => s.index === index);
  if (!serverAvailable || !segment) return [];
  const wanted: { itineraryId: string; legIndex: number; mode: Mode; path: [number, number][] }[] = [];
  for (const it of [segment.primary, ...segment.backups]) {
    it?.legs.forEach((leg, legIndex) => {
      if (leg.shaped || !SHAPEABLE.has(leg.mode) || leg.path.length < 2) return;
      if (answered.has(legKey(leg.mode, leg.path))) return;
      wanted.push({ itineraryId: it.id, legIndex, mode: leg.mode, path: leg.path });
    });
  }
  const patches: ShapePatch[] = [];
  for (let start = 0; start < wanted.length && serverAvailable; start += BATCH) {
    const batch = wanted.slice(start, start + BATCH);
    const res = await api.shapes(batch.map(({ mode, path }) => ({ mode, path })));
    serverAvailable = res.available;
    res.paths.forEach((path, i) => {
      const leg = batch[i];
      if (path) patches.push({ itineraryId: leg.itineraryId, legIndex: leg.legIndex, path });
      else if (res.available) answered.add(legKey(leg.mode, leg.path));
    });
  }
  return patches;
}

/** Apply shapes by itinerary id, so edits made while the request was in flight are kept. */
export function applyShapes(plan: Plan, patches: ShapePatch[]): Plan {
  if (!patches.length) return plan;
  const byItinerary = new Map<string, ShapePatch[]>();
  for (const p of patches) byItinerary.set(p.itineraryId, [...(byItinerary.get(p.itineraryId) ?? []), p]);
  const patchItinerary = (it: Itinerary): Itinerary => {
    const mine = byItinerary.get(it.id);
    if (!mine) return it;
    const legs = it.legs.map((leg, i) => {
      const p = mine.find((m) => m.legIndex === i);
      return p ? { ...leg, path: p.path, shaped: true } : leg;
    });
    return { ...it, legs };
  };
  return {
    ...plan,
    segments: plan.segments.map((s) => ({
      ...s,
      primary: s.primary ? patchItinerary(s.primary) : null,
      backups: s.backups.map(patchItinerary),
    })),
  };
}
